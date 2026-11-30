import { describe, expect, it } from "vitest";
import {
  readCursorUpTo,
  seenReceiptUpTo,
  type ObservedMessage,
} from "./observedReadState";

const incoming = (id: string, createdAtSec: number): ObservedMessage => ({
  id,
  createdAtSec,
  direction: "in",
});
const outgoing = (id: string, createdAtSec: number): ObservedMessage => ({
  id,
  createdAtSec,
  direction: "out",
});
const deleted = (message: ObservedMessage): ObservedMessage => ({
  ...message,
  deletedAtSec: message.createdAtSec + 1,
});

describe("seenReceiptUpTo", () => {
  it("stops short of a second whose other message has not been observed", () => {
    const messages = [
      incoming("a", 100),
      incoming("b", 300),
      incoming("c", 300),
    ];
    expect(seenReceiptUpTo(messages, new Set(["a", "b"]), 0)).toBe(100);
    expect(seenReceiptUpTo(messages, new Set(["a", "b", "c"]), 0)).toBe(300);
  });

  it("holds behind a tall row until it is observed, whatever newer rows were", () => {
    const messages = [incoming("tall", 100), incoming("after", 200)];
    expect(seenReceiptUpTo(messages, new Set(["after"]), 0)).toBeNull();
    expect(seenReceiptUpTo(messages, new Set(["after", "tall"]), 0)).toBe(200);
  });

  it("reaches the newest incoming message of a conversation shorter than the screen", () => {
    const messages = [
      incoming("a", 100),
      outgoing("o", 150),
      incoming("b", 200),
    ];
    expect(seenReceiptUpTo(messages, new Set(["a", "o", "b"]), 0)).toBe(200);
  });

  it("moves past a message never observed once it is deleted", () => {
    const messages = [incoming("a", 100), incoming("b", 200)];
    expect(seenReceiptUpTo(messages, new Set(["b"]), 0)).toBeNull();
    expect(
      seenReceiptUpTo([deleted(messages[0]!), messages[1]!], new Set(["b"]), 0),
    ).toBe(200);
  });

  it("counts nothing but observed rows as seen: not our replies, not messages loaded", () => {
    const messages = [
      incoming("a", 100),
      outgoing("reply", 200),
      incoming("b", 300),
    ];
    expect(seenReceiptUpTo(messages, new Set(["b", "reply"]), 0)).toBeNull();
  });

  it("counts what the last receipt covered as reported, and has nothing new to send without a newer observed message", () => {
    const messages = [
      incoming("a", 100),
      incoming("b", 200),
      incoming("c", 300),
    ];
    expect(seenReceiptUpTo(messages, new Set(["b"]), 100)).toBe(200);
    expect(seenReceiptUpTo(messages, new Set(["a"]), 200)).toBeNull();
  });
});

describe("readCursorUpTo", () => {
  it("moves to the newest message, ours included, once the incoming ones after the cursor were observed", () => {
    const messages = [
      incoming("a", 100),
      incoming("b", 200),
      outgoing("o", 250),
    ];
    expect(readCursorUpTo(messages, new Set(["b"]), 100)).toBe(250);
  });

  it("stops before an incoming message after the cursor that was not observed", () => {
    const messages = [
      incoming("a", 100),
      incoming("b", 200),
      incoming("c", 300),
    ];
    expect(readCursorUpTo(messages, new Set(["c"]), 100)).toBeNull();
    expect(readCursorUpTo(messages, new Set(["b"]), 100)).toBe(200);
  });

  it("without a cursor, counts the messages up to our last word as read and leaves a conversation whose last word is ours alone", () => {
    const messages = [
      incoming("a", 100),
      outgoing("o", 200),
      incoming("b", 300),
    ];
    expect(readCursorUpTo(messages, new Set(["b"]), 0)).toBe(300);
    expect(readCursorUpTo(messages.slice(0, 2), new Set(), 0)).toBeNull();
  });
});

type Event =
  | { readonly kind: "arrive"; readonly atSec: number }
  | { readonly kind: "observe"; readonly id: string }
  | { readonly kind: "delete"; readonly id: string }
  | { readonly kind: "userSends"; readonly atSec: number }
  | { readonly kind: "settle"; readonly ok: boolean }
  | { readonly kind: "blur" }
  | { readonly kind: "focus" };

/** The open chat as the messaging engine's read-cursor and seen-receipt hooks hold it. */
interface Chat {
  readonly messages: ObservedMessage[];
  /** Rows on screen during this visit, as the screen collects them. */
  observed: Set<string>;
  /** Rows on screen during any focused visit, for the invariant. */
  readonly everObserved: Set<string>;
  focused: boolean;
  readCursor: number;
  /** The hook's "already reported up to", bumped as a send starts and rolled back if it fails. */
  reportedUpTo: number;
  inFlight: { readonly position: number; readonly previous: number } | null;
  /** Positions a relay accepted for the peer. */
  readonly delivered: number[];
  /** For each position put on the wire, the incoming messages it covered that it must not have. */
  readonly sends: Array<{
    readonly position: number;
    readonly unseen: string[];
  }>;
}

const newChat = (): Chat => ({
  messages: [],
  observed: new Set(),
  everObserved: new Set(),
  focused: true,
  readCursor: 0,
  reportedUpTo: 0,
  inFlight: null,
  delivered: [],
  sends: [],
});

const live = (chat: Chat) =>
  chat.messages.filter(
    (message) => message.direction === "in" && !message.deletedAtSec,
  );

/** The invariant, stated apart from the code: covered means observed, or covered by a position the peer already got. */
const unseenCoveredBy = (chat: Chat, position: number) => {
  const deliveredUpTo = Math.max(0, ...chat.delivered);
  return live(chat)
    .filter(
      (message) =>
        message.createdAtSec <= position &&
        message.createdAtSec > deliveredUpTo &&
        !chat.everObserved.has(message.id),
    )
    .map((message) => message.id);
};

/** One run of both hooks' effects. */
const sync = (chat: Chat) => {
  if (!chat.focused) return;
  const cursor = readCursorUpTo(chat.messages, chat.observed, chat.readCursor);
  if (cursor !== null) chat.readCursor = cursor;
  const position = seenReceiptUpTo(
    chat.messages,
    chat.observed,
    chat.reportedUpTo,
  );
  if (position === null || chat.inFlight !== null) return;
  chat.sends.push({ position, unseen: unseenCoveredBy(chat, position) });
  chat.inFlight = { position, previous: chat.reportedUpTo };
  chat.reportedUpTo = position;
};

/** Applies `event`; true when the hooks' inputs changed, so their effects ran. */
const apply = (chat: Chat, event: Event): boolean => {
  switch (event.kind) {
    case "arrive":
    case "userSends":
      chat.messages.push(
        (event.kind === "arrive" ? incoming : outgoing)(
          `m${chat.messages.length}`,
          event.atSec,
        ),
      );
      break;
    case "observe":
      if (!chat.focused || chat.observed.has(event.id)) return false;
      chat.observed = new Set([...chat.observed, event.id]);
      chat.everObserved.add(event.id);
      break;
    case "delete": {
      const index = chat.messages.findIndex(({ id }) => id === event.id);
      chat.messages[index] = deleted(chat.messages[index]!);
      break;
    }
    case "settle": {
      const sent = chat.inFlight;
      if (sent === null) return false;
      chat.inFlight = null;
      if (!event.ok) {
        if (chat.reportedUpTo === sent.position)
          chat.reportedUpTo = sent.previous;
        return false;
      }
      chat.delivered.push(sent.position);
      break;
    }
    case "blur":
      chat.focused = false;
      chat.observed = new Set();
      return false;
    case "focus":
      if (chat.focused) return false;
      chat.focused = true;
      break;
  }
  sync(chat);
  return true;
};

const run = (events: ReadonlyArray<Event>) => {
  const chat = newChat();
  for (const event of events) apply(chat, event);
  return chat;
};

describe("the seen receipt over a chat's events", () => {
  it("does not report an older message never observed after the user replies, or views a newer one, in a chat without a cursor", () => {
    const afterReply = run([
      { kind: "arrive", atSec: 100 },
      { kind: "userSends", atSec: 200 },
      { kind: "arrive", atSec: 300 },
      { kind: "observe", id: "m2" },
    ]);
    expect(afterReply.sends).toEqual([]);

    const afterNewer = run([
      { kind: "arrive", atSec: 100 },
      { kind: "arrive", atSec: 300 },
      { kind: "observe", id: "m1" },
      { kind: "userSends", atSec: 350 },
    ]);
    expect(afterNewer.sends).toEqual([]);
    expect(afterNewer.readCursor).toBe(0);
  });

  it("does not report a message that arrives off screen older than another off-screen one", () => {
    const chat = run([
      { kind: "arrive", atSec: 100 },
      { kind: "observe", id: "m0" },
      { kind: "settle", ok: true },
      { kind: "arrive", atSec: 300 },
      { kind: "arrive", atSec: 200 },
    ]);
    expect(chat.sends.map(({ position }) => position)).toEqual([100]);
    expect(chat.readCursor).toBe(100);

    apply(chat, { kind: "observe", id: "m2" });
    apply(chat, { kind: "settle", ok: true });
    apply(chat, { kind: "observe", id: "m1" });
    expect(chat.sends.map(({ position }) => position)).toEqual([100, 200, 300]);
  });

  it("sends a position reached while a receipt was sending once that send succeeds", () => {
    const chat = run([
      { kind: "arrive", atSec: 100 },
      { kind: "arrive", atSec: 200 },
      { kind: "observe", id: "m0" },
      { kind: "observe", id: "m1" },
    ]);
    expect(chat.sends.map(({ position }) => position)).toEqual([100]);
    apply(chat, { kind: "settle", ok: true });
    expect(chat.sends.map(({ position }) => position)).toEqual([100, 200]);
  });

  it("rolls a failed send back and sends again on the next change, held by what arrived meanwhile", () => {
    const chat = run([
      { kind: "arrive", atSec: 100 },
      { kind: "observe", id: "m0" },
      { kind: "settle", ok: false },
    ]);
    expect(chat.reportedUpTo).toBe(0);
    apply(chat, { kind: "arrive", atSec: 50 });
    expect(chat.sends.map(({ position }) => position)).toEqual([100]);
    apply(chat, { kind: "observe", id: "m1" });
    expect(chat.sends.map(({ position }) => position)).toEqual([100, 100]);
  });

  it("never covers a message neither observed nor already reported, and reaches the newest once all are observed", () => {
    // A seeded generator, so a failure reproduces.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      // The high bits: an LCG's low bits repeat with a short period.
      return Math.floor((seed / 2 ** 31) * below);
    };
    const pick = <T>(items: ReadonlyArray<T>): T | undefined =>
      items[random(Math.max(1, items.length))];
    const nextEvent = (chat: Chat): Event => {
      const atSec = 1 + random(9);
      switch (random(8)) {
        case 0:
        case 1:
          return { kind: "arrive", atSec };
        case 2:
        case 3: {
          const id = pick(chat.messages)?.id;
          return id === undefined
            ? { kind: "arrive", atSec }
            : { kind: "observe", id };
        }
        case 4: {
          const id = pick(chat.messages.filter((m) => !m.deletedAtSec))?.id;
          return id === undefined
            ? { kind: "arrive", atSec }
            : { kind: "delete", id };
        }
        case 5:
          return { kind: "userSends", atSec };
        case 6:
          return { kind: "settle", ok: random(3) > 0 };
        default:
          return chat.focused ? { kind: "blur" } : { kind: "focus" };
      }
    };

    for (let runIndex = 0; runIndex < 2_000; runIndex++) {
      const chat = newChat();
      const log: Event[] = [];
      for (let step = 0; step < 30; step++) {
        const event = nextEvent(chat);
        log.push(event);
        const synced = apply(chat, event);
        const trace = JSON.stringify(log);

        expect(
          chat.sends.filter(({ unseen }) => unseen.length > 0),
          trace,
        ).toEqual([]);

        const newest = Math.max(0, ...live(chat).map((m) => m.createdAtSec));
        const allObserved = live(chat).every(({ id }) => chat.observed.has(id));
        if (synced && chat.focused && chat.inFlight === null && allObserved)
          expect(chat.reportedUpTo, trace).toBeGreaterThanOrEqual(newest);
      }
    }
  });
});

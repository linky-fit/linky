import { describe, expect, it } from "vitest";
import {
  mergeSeenWindow,
  readCursorUpTo,
  type ObservedMessage,
  type SeenWindow,
} from "./observedReadState";
import {
  makeSeenReceiptSender,
  SEEN_RECEIPT_RETRY_DELAYS_MS,
} from "./seenReceiptSender";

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

type Event =
  | { readonly kind: "arrive"; readonly atSec: number }
  | { readonly kind: "observe"; readonly id: string }
  | { readonly kind: "delete"; readonly id: string }
  | { readonly kind: "userSends"; readonly atSec: number }
  /** The queued send goes on the wire with the window it asks for then. */
  | { readonly kind: "publish" }
  /** The send ends: a published one accepted or not, a queued one with no relay connected. */
  | { readonly kind: "settle"; readonly ok: boolean }
  /** The retry timer fires. */
  | { readonly kind: "tick" }
  /** Another device of the identity reports a window and its echo arrives. */
  | {
      readonly kind: "echo";
      readonly sinceSec: number;
      readonly seenUpToSec: number;
    }
  | { readonly kind: "blur" }
  | { readonly kind: "focus" };

interface Send {
  readonly windowNow: () => SeenWindow | null;
  readonly resolve: (accepted: boolean) => void;
  published: SeenWindow | null;
}

/** The open chat, the sender under test, the read cursor and a fake relay. */
interface Chat {
  readonly sinceSec: number;
  messages: ObservedMessage[];
  /** Rows on screen during this visit, as the screen collects them. */
  observed: Set<string>;
  /** Rows on screen during any focused visit, for the invariant. */
  readonly everObserved: Set<string>;
  focused: boolean;
  readCursor: number;
  /** The windows kept as the peer's, from accepted sends and echoes. */
  confirmed: ReadonlyArray<SeenWindow>;
  /** Windows the peer got, from any device, in order. */
  readonly delivered: SeenWindow[];
  send: Send | null;
  retry: (() => void) | null;
  /** Failed sends since the last accepted one. */
  failures: number;
  /** For each window put on the wire, the incoming messages it covered that it must not have. */
  readonly wire: Array<{ readonly window: SeenWindow; unseen: string[] }>;
  readonly update: () => void;
}

const live = (chat: Chat) =>
  chat.messages.filter(
    (message) => message.direction === "in" && !message.deletedAtSec,
  );

/** The invariant, stated apart from the code: covered means observed here, or inside a window the peer already got. */
const unseenCoveredBy = (chat: Chat, window: SeenWindow) =>
  live(chat)
    .filter(
      ({ id, createdAtSec }) =>
        createdAtSec > window.sinceSec &&
        createdAtSec <= window.seenUpToSec &&
        !chat.everObserved.has(id) &&
        !chat.delivered.some(
          (got) =>
            createdAtSec > got.sinceSec && createdAtSec <= got.seenUpToSec,
        ),
    )
    .map(({ id }) => id);

const newChat = (sinceSec = 0): Chat => {
  const chat: Chat = {
    sinceSec,
    messages: [],
    observed: new Set(),
    everObserved: new Set(),
    focused: true,
    readCursor: 0,
    confirmed: [],
    delivered: [],
    send: null,
    retry: null,
    failures: 0,
    wire: [],
    update: () => {},
  };
  const sender = makeSeenReceiptSender({
    confirmed: () => chat.confirmed,
    record: (window) => {
      chat.confirmed = mergeSeenWindow(chat.confirmed, window);
    },
    send: (windowNow) =>
      new Promise((resolve) => {
        chat.send = { windowNow, resolve, published: null };
      }),
    schedule: (retry) => {
      chat.retry = retry;
      return () => {
        if (chat.retry === retry) chat.retry = null;
      };
    },
  });
  Object.assign(chat, {
    update: () =>
      sender.update(
        chat.focused
          ? {
              messages: chat.messages,
              observedIds: chat.observed,
              sinceSec: chat.sinceSec,
            }
          : null,
      ),
  });
  return chat;
};

const settled = async () => {
  for (let tick = 0; tick < 5; tick++) await Promise.resolve();
};

/** One run of the screen's effects: the read cursor's and the sender's. */
const sync = (chat: Chat) => {
  if (chat.focused) {
    const cursor = readCursorUpTo(
      chat.messages,
      chat.observed,
      chat.readCursor,
    );
    if (cursor !== null) chat.readCursor = cursor;
  }
  chat.update();
};

const settleSend = async (chat: Chat, ok: boolean) => {
  const send = chat.send;
  if (send === null) return;
  chat.send = null;
  // A send still queued ends only when no write relay connected.
  const accepted = ok && send.published !== null;
  if (accepted) {
    chat.delivered.push(send.published!);
    chat.failures = 0;
  } else chat.failures += 1;
  send.resolve(accepted);
  await settled();
};

const skipSend = async (chat: Chat) => {
  const send = chat.send;
  chat.send = null;
  send?.resolve(false);
  await settled();
};

const apply = async (chat: Chat, event: Event): Promise<void> => {
  switch (event.kind) {
    case "arrive":
    case "userSends":
      chat.messages = [
        ...chat.messages,
        (event.kind === "arrive" ? incoming : outgoing)(
          `m${chat.messages.length}`,
          event.atSec,
        ),
      ];
      break;
    case "observe":
      if (!chat.focused || chat.observed.has(event.id)) return;
      chat.observed = new Set([...chat.observed, event.id]);
      chat.everObserved.add(event.id);
      break;
    case "delete":
      chat.messages = chat.messages.map((message) =>
        message.id === event.id
          ? { ...message, deletedAtSec: message.createdAtSec + 1 }
          : message,
      );
      break;
    case "publish": {
      const send = chat.send;
      if (send === null || send.published !== null) return;
      const window = send.windowNow();
      if (window === null) return skipSend(chat);
      send.published = window;
      chat.wire.push({ window, unseen: unseenCoveredBy(chat, window) });
      return;
    }
    case "settle":
      return settleSend(chat, event.ok);
    case "tick": {
      const retry = chat.retry;
      chat.retry = null;
      retry?.();
      await settled();
      return;
    }
    case "echo": {
      const window = {
        sinceSec: event.sinceSec,
        seenUpToSec: event.seenUpToSec,
      };
      chat.delivered.push(window);
      chat.confirmed = mergeSeenWindow(chat.confirmed, window);
      return;
    }
    case "blur":
      chat.focused = false;
      chat.observed = new Set();
      break;
    case "focus":
      if (chat.focused) return;
      chat.focused = true;
      break;
  }
  sync(chat);
  await settled();
};

const run = async (events: ReadonlyArray<Event>, sinceSec = 0) => {
  const chat = newChat(sinceSec);
  for (const event of events) await apply(chat, event);
  return chat;
};

const wirePositions = (chat: Chat) =>
  chat.wire.map(({ window }) => window.seenUpToSec);

describe("the seen receipt over a chat's events", () => {
  it("does not report an older message never observed after the user replies, or views a newer one, in a chat without a cursor", async () => {
    const afterReply = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "userSends", atSec: 200 },
      { kind: "arrive", atSec: 300 },
      { kind: "observe", id: "m2" },
      { kind: "publish" },
    ]);
    expect(afterReply.wire).toEqual([]);

    const afterNewer = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "arrive", atSec: 300 },
      { kind: "observe", id: "m1" },
      { kind: "userSends", atSec: 350 },
      { kind: "publish" },
    ]);
    expect(afterNewer.wire).toEqual([]);
    expect(afterNewer.readCursor).toBe(0);
  });

  it("does not report a message that arrives off screen older than another off-screen one", async () => {
    const chat = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "observe", id: "m0" },
      { kind: "publish" },
      { kind: "settle", ok: true },
      { kind: "arrive", atSec: 300 },
      { kind: "arrive", atSec: 200 },
    ]);
    expect(wirePositions(chat)).toEqual([100]);
    expect(chat.readCursor).toBe(100);

    await apply(chat, { kind: "observe", id: "m2" });
    await apply(chat, { kind: "publish" });
    await apply(chat, { kind: "settle", ok: true });
    await apply(chat, { kind: "observe", id: "m1" });
    await apply(chat, { kind: "publish" });
    expect(wirePositions(chat)).toEqual([100, 200, 300]);
  });

  it("sends a position reached while a receipt was sending once that send succeeds", async () => {
    const chat = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "arrive", atSec: 200 },
      { kind: "observe", id: "m0" },
      { kind: "publish" },
      { kind: "observe", id: "m1" },
    ]);
    expect(wirePositions(chat)).toEqual([100]);
    await apply(chat, { kind: "settle", ok: true });
    await apply(chat, { kind: "publish" });
    expect(wirePositions(chat)).toEqual([100, 200]);
  });

  it("holds behind a message only another device's window passed over, until it is observed here", async () => {
    const chat = await run(
      [
        { kind: "arrive", atSec: 150 },
        { kind: "arrive", atSec: 220 },
        { kind: "echo", sinceSec: 200, seenUpToSec: 250 },
        { kind: "arrive", atSec: 300 },
        { kind: "observe", id: "m2" },
        { kind: "publish" },
      ],
      100,
    );
    expect(chat.wire).toEqual([]);

    await apply(chat, { kind: "observe", id: "m0" });
    await apply(chat, { kind: "publish" });
    expect(chat.wire).toEqual([
      { window: { sinceSec: 100, seenUpToSec: 300 }, unseen: [] },
    ]);
  });

  it("publishes the position as it stands when the send goes on the wire, held by an older message that arrived while it was queued", async () => {
    const chat = await run([
      { kind: "arrive", atSec: 300 },
      { kind: "observe", id: "m0" },
      { kind: "arrive", atSec: 150 },
      { kind: "publish" },
    ]);
    expect(chat.wire).toEqual([]);

    await apply(chat, { kind: "observe", id: "m1" });
    await apply(chat, { kind: "publish" });
    expect(wirePositions(chat)).toEqual([300]);
  });

  it("retries a failed send from the latest observations while the conversation is watched, a bounded number of times", async () => {
    const chat = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "arrive", atSec: 200 },
      { kind: "observe", id: "m0" },
      { kind: "publish" },
      { kind: "observe", id: "m1" },
      { kind: "settle", ok: false },
    ]);
    expect(chat.send).toBeNull();
    await apply(chat, { kind: "tick" });
    await apply(chat, { kind: "publish" });
    expect(wirePositions(chat)).toEqual([100, 200]);

    for (let retry = 0; retry < SEEN_RECEIPT_RETRY_DELAYS_MS.length; retry++) {
      await apply(chat, { kind: "settle", ok: false });
      await apply(chat, { kind: "tick" });
    }
    expect(chat.send).toBeNull();
    expect(chat.retry).toBeNull();
  });

  it("stops retrying once the conversation is no longer watched", async () => {
    const chat = await run([
      { kind: "arrive", atSec: 100 },
      { kind: "observe", id: "m0" },
      { kind: "settle", ok: false },
      { kind: "blur" },
    ]);
    expect(chat.retry).toBeNull();
  });

  it("never covers a message neither observed nor inside a window the peer got, and reaches the newest once all are observed", async () => {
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
      switch (random(12)) {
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
          return { kind: "publish" };
        case 7:
          return { kind: "settle", ok: random(3) > 0 };
        case 8:
          return { kind: "tick" };
        case 9: {
          const sinceSec = random(8);
          return {
            kind: "echo",
            sinceSec,
            seenUpToSec: sinceSec + 1 + random(9 - sinceSec),
          };
        }
        default:
          return chat.focused ? { kind: "blur" } : { kind: "focus" };
      }
    };

    for (let runIndex = 0; runIndex < 2_000; runIndex++) {
      const chat = newChat(random(3));
      const log: Event[] = [];
      for (let step = 0; step < 40; step++) {
        const event = nextEvent(chat);
        log.push(event);
        await apply(chat, event);
        const trace = JSON.stringify({ sinceSec: chat.sinceSec, log });

        expect(
          chat.wire.filter(({ unseen }) => unseen.length > 0),
          trace,
        ).toEqual([]);

        // Liveness: with nothing pending, all observed and retries left, the peer has the newest.
        const newest = Math.max(
          chat.sinceSec,
          ...live(chat).map(({ createdAtSec }) => createdAtSec),
        );
        const allObserved = live(chat).every(({ id }) => chat.observed.has(id));
        const quiet = chat.send === null && chat.retry === null;
        const retriesLeft =
          chat.failures <= SEEN_RECEIPT_RETRY_DELAYS_MS.length;
        if (chat.focused && quiet && allObserved && retriesLeft)
          expect(
            Math.max(
              chat.sinceSec,
              ...chat.confirmed.map(({ seenUpToSec }) => seenUpToSec),
            ),
            trace,
          ).toBeGreaterThanOrEqual(newest);
      }
    }
    // 80,000 steps: under a second alone, past 5s on a CI runner busy with every workspace's suite.
  }, 30_000);
});

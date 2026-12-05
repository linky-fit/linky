import { describe, expect, it } from "vitest";
import {
  mergeSeenWindow,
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
    expect(seenReceiptUpTo(messages, new Set(["a", "b"]), 0, [])).toBe(100);
    expect(seenReceiptUpTo(messages, new Set(["a", "b", "c"]), 0, [])).toBe(
      300,
    );
  });

  it("holds behind a tall row until it is observed, whatever newer rows were", () => {
    const messages = [incoming("tall", 100), incoming("after", 200)];
    expect(seenReceiptUpTo(messages, new Set(["after"]), 0, [])).toBeNull();
    expect(seenReceiptUpTo(messages, new Set(["after", "tall"]), 0, [])).toBe(
      200,
    );
  });

  it("reaches the newest incoming message of a conversation shorter than the screen", () => {
    const messages = [
      incoming("a", 100),
      outgoing("o", 150),
      incoming("b", 200),
    ];
    expect(seenReceiptUpTo(messages, new Set(["a", "o", "b"]), 0, [])).toBe(
      200,
    );
  });

  it("moves past a message never observed once it is deleted", () => {
    const messages = [incoming("a", 100), incoming("b", 200)];
    expect(seenReceiptUpTo(messages, new Set(["b"]), 0, [])).toBeNull();
    expect(
      seenReceiptUpTo(
        [deleted(messages[0]!), messages[1]!],
        new Set(["b"]),
        0,
        [],
      ),
    ).toBe(200);
  });

  it("counts nothing but observed rows as seen: not our replies, not messages loaded", () => {
    const messages = [
      incoming("a", 100),
      outgoing("reply", 200),
      incoming("b", 300),
    ];
    expect(
      seenReceiptUpTo(messages, new Set(["b", "reply"]), 0, []),
    ).toBeNull();
  });

  it("counts what a confirmed window covered as reported, and has nothing new to send without a newer observed message", () => {
    const messages = [
      incoming("a", 100),
      incoming("b", 200),
      incoming("c", 300),
    ];
    const window = (seenUpToSec: number) => [{ sinceSec: 50, seenUpToSec }];
    expect(seenReceiptUpTo(messages, new Set(["b"]), 50, window(100))).toBe(
      200,
    );
    expect(
      seenReceiptUpTo(messages, new Set(["a"]), 50, window(200)),
    ).toBeNull();
  });

  it("holds behind a message no confirmed window covered, although a newer window reached past it", () => {
    const messages = [
      incoming("old", 150),
      incoming("theirs", 220),
      incoming("new", 300),
    ];
    const otherDevice = [{ sinceSec: 200, seenUpToSec: 250 }];

    expect(
      seenReceiptUpTo(messages, new Set(["new"]), 100, otherDevice),
    ).toBeNull();
    expect(
      seenReceiptUpTo(messages, new Set(["new", "old"]), 100, otherDevice),
    ).toBe(300);
  });

  it("ignores messages before its own baseline", () => {
    const messages = [incoming("before", 50), incoming("after", 150)];
    expect(seenReceiptUpTo(messages, new Set(["after"]), 100, [])).toBe(150);
  });
});

describe("mergeSeenWindow", () => {
  it("merges overlapping and touching windows and keeps apart ones", () => {
    const windows = mergeSeenWindow(
      mergeSeenWindow([{ sinceSec: 200, seenUpToSec: 250 }], {
        sinceSec: 10,
        seenUpToSec: 20,
      }),
      { sinceSec: 100, seenUpToSec: 200 },
    );
    expect(windows).toEqual([
      { sinceSec: 10, seenUpToSec: 20 },
      { sinceSec: 100, seenUpToSec: 250 },
    ]);
  });

  it("keeps the newest eight", () => {
    let windows: ReturnType<typeof mergeSeenWindow> = [];
    for (let index = 0; index < 10; index++)
      windows = mergeSeenWindow(windows, {
        sinceSec: index * 10,
        seenUpToSec: index * 10 + 5,
      });
    expect(windows.map(({ sinceSec }) => sinceSec)).toEqual([
      20, 30, 40, 50, 60, 70, 80, 90,
    ]);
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

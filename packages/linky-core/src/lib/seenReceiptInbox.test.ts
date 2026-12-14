import { expect, it } from "vitest";
import { resolvePeerSeenAdvance } from "./seenReceiptInbox";

it("keeps earlier check marks when a second device advances an overlapping receipt", () => {
  const previous = { sinceSec: 10, seenUpToSec: 30 };
  expect(
    resolvePeerSeenAdvance(previous, { sinceSec: 20, seenUpToSec: 40 }, 50),
  ).toEqual({ sinceSec: 10, seenUpToSec: 40 });
  expect(
    resolvePeerSeenAdvance(previous, { sinceSec: 35, seenUpToSec: 40 }, 50),
  ).toEqual({ sinceSec: 35, seenUpToSec: 40 });
  expect(
    resolvePeerSeenAdvance(previous, { sinceSec: 10, seenUpToSec: 25 }, 50),
  ).toBeNull();
});

it("accepts a wider window at the same cursor exactly once", () => {
  const narrow = { sinceSec: 30, seenUpToSec: 50 };
  const full = { sinceSec: 10, seenUpToSec: 50 };
  expect(
    resolvePeerSeenAdvance(narrow, { sinceSec: 10, seenUpToSec: 35 }, 60),
  ).toEqual(full);
  const earlier = { sinceSec: 10, seenUpToSec: 20 };
  expect(resolvePeerSeenAdvance(narrow, earlier, 60)).toEqual(earlier);
  expect(resolvePeerSeenAdvance(narrow, full, 60)).toEqual(full);
  expect(resolvePeerSeenAdvance(full, full, 60)).toBeNull();
  expect(resolvePeerSeenAdvance(full, narrow, 60)).toBeNull();
});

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

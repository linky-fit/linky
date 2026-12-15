import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { describe, expect, it } from "vitest";
import { contactNamesOf } from "./pushedNotification";

const jana = makeIdentity().pubkey;
const otherJana = makeIdentity().pubkey;
const petr = makeIdentity().pubkey;

describe("contactNamesOf", () => {
  it("keeps a saved caller without a display name eligible for call wakes", () => {
    const npub = encodeNpub(petr);
    expect(contactNamesOf([{ npub }])[petr]).toBe(formatShortNpub(npub));
  });

  it("names each contact as the contact list does, leaving deleted ones out", () => {
    const names = contactNamesOf([
      { npub: encodeNpub(jana), name: "Jana" },
      { npub: encodeNpub(jana) },
      { npub: encodeNpub(otherJana), name: "Jana" },
      { npub: encodeNpub(petr), name: "Petr", archivedAtSec: 1_754_000_000 },
      { npub: null, name: "No key" },
    ]);
    expect(Object.keys(names).sort()).toEqual([jana, otherJana].sort());
    expect(names[jana]).toMatch(/^Jana \(npub1/);
    expect(names[jana]).not.toBe(names[otherJana]);
  });
});

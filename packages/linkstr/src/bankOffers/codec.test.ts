import { Result } from "effect";
import { getEventHash } from "nostr-tools";
import { UnixSeconds } from "../domain/primitives";
import { makeIdentity } from "../testing";
import { decodeBankOfferRumor, encodeBankOfferRumor } from "./codec";
import { BankOfferDraft, BankOfferId } from "./domain";

const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;
const sentAt = UnixSeconds.make(1_754_000_000);
const draft = new BankOfferDraft({
  to: bob,
  offerId: BankOfferId.make("offer-1"),
  status: "offered",
  amountSat: 10000,
  fiatAmount: "250.00",
  currency: "CZK",
  expiresAtSec: UnixSeconds.make(sentAt + 300),
});
const rumor = encodeBankOfferRumor(draft, alice, sentAt);

describe("proxy payment rumors", () => {
  it("binds the peer and exact terms without exposing bank details or depending on Linky tags", () => {
    expect(rumor.content).toBe("");
    expect(rumor.id).toBe(getEventHash(rumor));
    expect(rumor.tags).toEqual([
      ["p", bob],
      ["offer", "offer-1"],
      ["status", "offered"],
      ["sat", "10000"],
      ["fiat", "250.00", "CZK"],
      ["expires", String(sentAt + 300)],
      ["linky", "bank_payment_offer"],
    ]);
    const standard = { ...rumor, tags: rumor.tags.slice(0, -1) };
    standard.id = getEventHash(standard);
    expect(
      Result.getOrThrow(decodeBankOfferRumor(standard, bob)),
    ).toMatchObject({
      from: alice,
      offerer: alice,
      amountSat: 10000,
      fiatAmount: "250.00",
      currency: "CZK",
    });
    expect(
      Result.getOrThrow(decodeBankOfferRumor(standard, alice)),
    ).toMatchObject({ to: bob });
    expect(
      Result.isFailure(decodeBankOfferRumor(standard, makeIdentity().pubkey)),
    ).toBe(true);
  });

  it("rejects ambiguous participants, amounts, statuses, deadlines and misplaced bank data", () => {
    for (const tag of [
      ["p", alice],
      ["sat", "1.5"],
      ["sat", "9007199254740992"],
      ["fiat", "0.00", "CZK"],
      ["status", "unknown"],
      ["expires", "0"],
    ]) {
      const tags = rumor.tags.map((t) => (t[0] === tag[0] ? tag : t));
      expect(
        Result.isFailure(decodeBankOfferRumor({ ...rumor, tags }, bob)),
      ).toBe(true);
    }
    for (const tags of [
      [...rumor.tags, ["p", alice]],
      [...rumor.tags, ["status", "offered"]],
      rumor.tags.filter((t) => t[0] !== "expires"),
    ]) {
      expect(
        Result.isFailure(decodeBankOfferRumor({ ...rumor, tags }, bob)),
      ).toBe(true);
    }
    expect(
      Result.isFailure(
        decodeBankOfferRumor({ ...rumor, content: "SPD*secret" }, bob),
      ),
    ).toBe(true);
  });

  it("only sends instructions on selection and identifies the payer on a reply", () => {
    const paid = encodeBankOfferRumor(
      new BankOfferDraft({
        ...draft,
        to: alice,
        status: "bank_paid",
        spdPayload: "SPD*secret",
      }),
      bob,
      sentAt,
    );
    expect(paid.content).toBe("");
    expect(Result.getOrThrow(decodeBankOfferRumor(paid, alice))).toMatchObject({
      from: bob,
      offerer: alice,
      status: "bank_paid",
      expiresAtSec: null,
    });
  });

  it("lets the payer set a later deadline without taking the offerer's role", () => {
    const expiresAtSec = UnixSeconds.make(sentAt + 360);
    const extended = encodeBankOfferRumor(
      new BankOfferDraft({
        ...draft,
        to: alice,
        status: "extended",
        expiresAtSec,
      }),
      bob,
      sentAt,
    );
    expect(
      Result.getOrThrow(decodeBankOfferRumor(extended, alice)),
    ).toMatchObject({ from: bob, offerer: alice, expiresAtSec });
    const tags = extended.tags.filter(([name]) => name !== "expires");
    expect(
      Result.isFailure(decodeBankOfferRumor({ ...extended, tags }, alice)),
    ).toBe(true);
  });
});

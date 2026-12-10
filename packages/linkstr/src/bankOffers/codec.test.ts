import { Result } from "effect";
import { getEventHash } from "nostr-tools";
import { ClientId, Pubkey, UnixSeconds } from "../domain/primitives";
import { Rumor } from "../internal/nostrEvent";
import type { NostrTags } from "../internal/nostrEvent";
import { decodeBankOfferRumor, encodeBankOfferRumor } from "./codec";
import { makeIdentity } from "../testing";
import { BankOfferDraft, BankOfferId } from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const sentAt = UnixSeconds.make(1_754_000_000);
const clientId = ClientId.make("client-1");
const offerId = BankOfferId.make("offer-1");

const draft = new BankOfferDraft({
  to: bob.pubkey,
  offerId,
  offerer: alice.pubkey,
  status: "bank_paid",
  amountText: "1 000 Kč",
  text: "Bankovní platba byla označena jako zaplacená.",
  amountSat: 50_000,
  initiatedAtSec: UnixSeconds.make(sentAt - 120),
  expiresAtSec: UnixSeconds.make(sentAt + 300),
  extensionSec: 60,
  spdPayload: "SPD*1.0*ACC:CZ123",
});

const withHash = (fields: {
  readonly pubkey: Pubkey;
  readonly created_at: UnixSeconds;
  readonly kind: number;
  readonly tags: NostrTags;
  readonly content: string;
}): Rumor => new Rumor({ ...fields, id: getEventHash(fields) });

const legacyRumor = (overrides?: {
  readonly tags?: NostrTags;
  readonly content?: string;
  readonly pubkey?: Pubkey;
}): Rumor =>
  withHash({
    pubkey: overrides?.pubkey ?? alice.pubkey,
    created_at: sentAt,
    kind: 24135,
    tags: overrides?.tags ?? [
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
      ["offer", offerId],
      ["offerer", alice.pubkey],
      ["linky", "bank_payment_offer"],
      ["status", "offered"],
    ],
    content:
      overrides?.content ??
      `{"amountText":"1 000 Kč","offerId":"offer-1","offererPublicKey":"${alice.pubkey}","status":"offered","statusUpdatedAtSec":1754000000,"text":"Zaplatíš za mě bankovní platbu?","type":"linky.bank_payment_offer","version":1,"initiatedAtSec":1754000000,"expiresAtSec":1754000300,"amountSat":50000,"spdPayload":"SPD*1.0*ACC:CZ123"}`,
  });

describe("bank offer rumor encoding", () => {
  it("preserves the legacy tag and content key order exactly", () => {
    const rumor = encodeBankOfferRumor(draft, alice.pubkey, sentAt, clientId);

    expect(rumor.tags).toEqual([
      ["p", bob.pubkey],
      ["p", alice.pubkey],
      ["client", clientId],
      ["offer", offerId],
      ["offerer", alice.pubkey],
      ["linky", "bank_payment_offer"],
      ["status", "bank_paid"],
    ]);
    expect(rumor.content).toBe(
      `{"amountText":"1 000 Kč","offerId":"offer-1","offererPublicKey":"${alice.pubkey}","status":"bank_paid","statusUpdatedAtSec":1754000000,"text":"Bankovní platba byla označena jako zaplacená.","type":"linky.bank_payment_offer","version":1,"initiatedAtSec":1753999880,"bankPaidAtSec":1754000000,"expiresAtSec":1754000300,"extensionSec":60,"amountSat":50000,"spdPayload":"SPD*1.0*ACC:CZ123"}`,
    );
    expect(rumor.id).toBe(getEventHash(rumor));
  });
});

describe("bank offer rumor decoding", () => {
  it("round-trips the encoded snapshot", () => {
    const rumor = encodeBankOfferRumor(
      new BankOfferDraft({ ...draft, to: alice.pubkey }),
      bob.pubkey,
      sentAt,
      clientId,
    );

    expect(decodeBankOfferRumor(rumor, alice.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "BankOfferSnapshotReceived",
          snapshotId: rumor.id,
          from: bob.pubkey,
          offerId,
          offerer: alice.pubkey,
          status: "bank_paid",
          amountText: "1 000 Kč",
          text: "Bankovní platba byla označena jako zaplacená.",
          amountSat: 50_000,
          initiatedAtSec: sentAt - 120,
          bankPaidAtSec: sentAt,
          expiresAtSec: sentAt + 300,
          extensionSec: 60,
          spdPayload: "SPD*1.0*ACC:CZ123",
          statusUpdatedAtSec: sentAt,
          clientId,
          sentAt,
        }),
      ),
    );
  });

  it("decodes the offerer's own self copy as a confirmation addressed to the recipient", () => {
    const rumor = encodeBankOfferRumor(
      new BankOfferDraft({ ...draft, status: "offered" }),
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(decodeBankOfferRumor(rumor, alice.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "OwnBankOfferSnapshotConfirmed",
          to: bob.pubkey,
          offerer: alice.pubkey,
        }),
      ),
    );
  });

  it("decodes a legacy-built fixture", () => {
    const rumor = legacyRumor();

    expect(decodeBankOfferRumor(rumor, bob.pubkey)).toEqual(
      Result.succeed(
        expect.objectContaining({
          snapshotId: rumor.id,
          offerId: "offer-1",
          status: "offered",
          amountText: "1 000 Kč",
          initiatedAtSec: sentAt,
          expiresAtSec: sentAt + 300,
          amountSat: 50_000,
        }),
      ),
    );
  });
});

describe("bank offer author roles", () => {
  it("rejects a recipient claiming the offerer's status", () => {
    const rumor = encodeBankOfferRumor(
      new BankOfferDraft({ ...draft, to: alice.pubkey, status: "offered" }),
      bob.pubkey,
      sentAt,
      clientId,
    );
    expect(decodeBankOfferRumor(rumor, alice.pubkey)).toEqual(
      Result.fail("invalid-bank-offer"),
    );
  });

  it("rejects an outsider claiming to pay someone else's offer", () => {
    const outsider = makeIdentity();
    const rumor = encodeBankOfferRumor(
      new BankOfferDraft({ ...draft, offerer: outsider.pubkey }),
      alice.pubkey,
      sentAt,
      clientId,
    );
    expect(decodeBankOfferRumor(rumor, bob.pubkey)).toEqual(
      Result.fail("invalid-bank-offer"),
    );
  });
});

import { BankOfferId, encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import { describe, expect, it } from "vitest";
import { createLinkyBankPaymentOfferEvent } from "../testing/bankPaymentOfferEvent";
import type { LocalNostrMessage } from "../types/appTypes";
import {
  compareEntries,
  findOfferEntries,
  queuedBankPaymentOfferRecipients,
} from "./bankPaymentOfferEntries";

const NOW = 1_730_000_000;
const owner = makeIdentity();
const peerB = makeIdentity();
const peerC = makeIdentity();

const row = (
  contactId: string,
  status: BankOfferStatus,
  offerId = "offer-1",
  createdAtSec = NOW,
): LocalNostrMessage => ({
  contactId,
  content: createLinkyBankPaymentOfferEvent({
    amountText: "250 Kč",
    clientId: `${contactId}-${status}`,
    createdAt: createdAtSec,
    offerId,
    offererPublicKey: owner.pubkey,
    recipientPublicKey: peerB.pubkey,
    senderPublicKey: owner.pubkey,
    status,
  }).content,
  createdAtSec,
  direction: "out",
  id: `${contactId}-${offerId}`,
  pubkey: owner.pubkey,
  rumorId: null,
  wrapId: `wrap-${contactId}-${offerId}`,
});

describe("bank payment offer entries", () => {
  it("finds one offer's threads and orders them by how far they got", () => {
    const entries = findOfferEntries(
      [
        row("b", "accepted"),
        row("c", "offered"),
        row("b", "offered", "offer-2"),
      ],
      "offer-1",
    );
    expect(entries.map(({ message }) => message.contactId)).toEqual(["b", "c"]);
    expect(
      [...entries].sort(compareEntries).map(({ info }) => info.status),
    ).toEqual(["offered", "accepted"]);
  });

  it("lists queued recipients who have no thread yet", () => {
    const contacts = [
      { id: "b", npub: encodeNpub(peerB.pubkey) },
      { id: "c", npub: encodeNpub(peerC.pubkey) },
    ];
    const queued = queuedBankPaymentOfferRecipients(
      {
        amountSat: 1,
        amountText: "1",
        createdAtSec: NOW,
        expiresAtSec: NOW + 300,
        offerId: BankOfferId.make("offer-1"),
        ownerPubkey: owner.pubkey,
        pending: [
          { dueAtSec: NOW + 10, peer: peerB.pubkey },
          { dueAtSec: NOW + 20, peer: peerC.pubkey },
        ],
      },
      contacts,
      findOfferEntries([row("b", "offered")], "offer-1"),
    );
    expect(queued).toEqual([{ contact: contacts[1], peer: peerC.pubkey }]);
  });
});

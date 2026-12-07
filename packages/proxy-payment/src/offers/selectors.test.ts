import { BankOfferId, UnixSeconds } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { me, other, payer, snapshot, START } from "../testing/offers";
import {
  activeBankPaymentOffers,
  bankPaymentOfferDetailsRecipient,
  bankPaymentOfferGroupResponses,
  bankPaymentOfferResponderSteps,
  hasPendingBankPaymentOfferResponderWork,
} from "./selectors";
import {
  applyBankPaymentOfferSnapshot,
  emptyBankPaymentOfferState,
  type BankPaymentOfferState,
} from "./state";

const at = (offset: number) => UnixSeconds.make(START + offset);

const book = (...events: ReturnType<typeof snapshot>[]) =>
  events.reduce<BankPaymentOfferState>(
    (state, event) =>
      applyBankPaymentOfferSnapshot(state, event, me, START + 1).state,
    emptyBankPaymentOfferState,
  ).offers;

describe("activeBankPaymentOffers", () => {
  it("removes an expired or globally completed proxy payment", () => {
    const offered = book(snapshot("offered", true));
    expect(activeBankPaymentOffers(offered, START + 300).peers.size).toBe(0);

    const canceled = book(
      snapshot("offered", true),
      snapshot("canceled", true, { from: other, sentAt: at(50) }),
    );
    expect(activeBankPaymentOffers(canceled, START + 60).peers.size).toBe(0);
  });
});

describe("bankPaymentOfferResponderSteps", () => {
  it("picks the earliest acceptance and lists the others as losers", () => {
    const offers = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { from: other, sentAt: at(2) }),
      snapshot("accepted", false, { sentAt: at(3) }),
    );
    const [step] = bankPaymentOfferResponderSteps(offers, me);
    expect(step).toMatchObject({ ended: false, winner: null });
    expect(step?.candidate?.peer).toBe(other);
    expect(step?.losers.map((offer) => offer.peer)).toEqual([payer]);
    expect(hasPendingBankPaymentOfferResponderWork(offers, me, START + 4)).toBe(
      true,
    );
    expect(
      hasPendingBankPaymentOfferResponderWork(offers, me, START + 400),
    ).toBe(false);
  });

  it("keeps closing losers once a winner holds the bank details", () => {
    const offers = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { sentAt: at(2) }),
      snapshot("bank_details_sent", true, { sentAt: at(3) }),
    );
    const [step] = bankPaymentOfferResponderSteps(offers, me);
    expect(step?.winner?.peer).toBe(payer);
    expect(step?.candidate).toBeNull();
    expect(step?.losers.map((offer) => offer.peer)).toEqual([other]);
    expect(hasPendingBankPaymentOfferResponderWork(offers, me, START + 4)).toBe(
      false,
    );
  });

  it("names the recipient of a stale-dated bank-details snapshot the winner", () => {
    // The payer's clock ran ahead: its acceptance is dated after the details.
    const offers = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { sentAt: at(5) }),
      snapshot("bank_details_sent", true, { sentAt: at(3) }),
      snapshot("accepted", false, { from: other, sentAt: at(4) }),
    );
    expect(offers.find((offer) => offer.peer === payer)).toMatchObject({
      bankDetailsSentAtSec: START + 3,
      status: "accepted",
    });
    const [step] = bankPaymentOfferResponderSteps(offers, me);
    expect(step?.winner?.peer).toBe(payer);
    expect(step?.candidate).toBeNull();
    expect(step?.losers.map((offer) => offer.peer)).toEqual([other]);
    expect(hasPendingBankPaymentOfferResponderWork(offers, me, START + 6)).toBe(
      false,
    );
  });

  it("marks an ended offer and ignores offers of other offerers", () => {
    const offers = book(
      snapshot("settled", true),
      snapshot("offered", false, {
        offerId: BankOfferId.make("offer-2"),
        offerer: payer,
      }),
    );
    expect(bankPaymentOfferResponderSteps(offers, me)).toEqual([
      expect.objectContaining({ ended: true, offerId: "offer-1" }),
    ]);
  });
});

describe("bankPaymentOfferDetailsRecipient", () => {
  const recipientOf = (
    offers: ReturnType<typeof book>,
    pin: Parameters<typeof bankPaymentOfferDetailsRecipient>[1],
  ) => {
    const [step] = bankPaymentOfferResponderSteps(offers, me);
    if (!step) throw new Error("missing step");
    return bankPaymentOfferDetailsRecipient(step, pin)?.peer ?? null;
  };
  // Both accepted in the same second; the tie-break by pubkey prefers `first`.
  const last = payer.localeCompare(other) < 0 ? other : payer;
  const bothAccepted = book(
    snapshot("offered", true),
    snapshot("offered", true, { from: other }),
    snapshot("accepted", false, { from: other, sentAt: at(2) }),
    snapshot("accepted", false, { sentAt: at(2) }),
  );

  it("sends only to the pinned payer, even when another acceptance comes first", () => {
    expect(recipientOf(bothAccepted, { delivered: false, peer: last })).toBe(
      last,
    );
    expect(
      recipientOf(bothAccepted, { delivered: true, peer: last }),
    ).toBeNull();
  });

  it("never picks anyone new once someone holds the details", () => {
    const evidenced = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { sentAt: at(2) }),
      snapshot("accepted", false, { from: other, sentAt: at(2) }),
      snapshot("bank_details_sent", true, { sentAt: at(3) }),
    );
    expect(recipientOf(evidenced, null)).toBeNull();
    expect(
      recipientOf(evidenced, { delivered: false, peer: other }),
    ).toBeNull();
  });

  it("waits while the pinned payer has not accepted and skips a paid one", () => {
    const pinnedOffered = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { from: other, sentAt: at(2) }),
    );
    expect(
      recipientOf(pinnedOffered, { delivered: false, peer: payer }),
    ).toBeNull();
    const paid = book(
      snapshot("offered", true),
      snapshot("accepted", false, { sentAt: at(2) }),
      snapshot("bank_details_sent", true, { sentAt: at(3) }),
      snapshot("bank_paid", false, { sentAt: at(4) }),
    );
    expect(recipientOf(paid, { delivered: false, peer: payer })).toBeNull();
  });
});

describe("bankPaymentOfferGroupResponses", () => {
  it("cancels every open thread and pushes only the most advanced recipient", () => {
    const offers = book(
      snapshot("offered", true),
      snapshot("offered", true, { from: other }),
      snapshot("accepted", false, { from: other, sentAt: at(2) }),
    );
    const { alreadyDone, targets } = bankPaymentOfferGroupResponses(
      offers,
      BankOfferId.make("offer-1"),
      "canceled",
    );
    expect(alreadyDone).toBe(false);
    expect(
      targets.map(({ offer, withPush }) => [offer.peer, withPush]),
    ).toEqual([
      [payer, false],
      [other, true],
    ]);
  });

  it("skips threads already carrying the status and never cancels a settled one", () => {
    const offers = book(
      snapshot("settled", true),
      snapshot("accepted_by_other", true, { from: other }),
    );
    expect(
      bankPaymentOfferGroupResponses(
        offers,
        BankOfferId.make("offer-1"),
        "canceled",
      ).targets.map(({ offer }) => offer.peer),
    ).toEqual([other]);
    expect(
      bankPaymentOfferGroupResponses(
        offers,
        BankOfferId.make("offer-1"),
        "settled",
      ),
    ).toMatchObject({ alreadyDone: true });
  });
});

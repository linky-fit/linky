import { UnixSeconds } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import {
  me,
  other,
  payer,
  receiptFor,
  snapshot,
  START,
} from "../testing/offers";
import { bankPaymentOfferResponseDraft } from "./drafts";
import {
  applyBankPaymentOfferReceipt,
  applyBankPaymentOfferSnapshot,
  emptyBankPaymentOfferState,
  type BankPaymentOfferState,
} from "./state";

const NOW = START + 10;

class Book {
  state: BankPaymentOfferState = emptyBankPaymentOfferState;

  apply(event: ReturnType<typeof snapshot>, nowSec = NOW) {
    const result = applyBankPaymentOfferSnapshot(this.state, event, me, nowSec);
    this.state = result.state;
    return result.accepted.map(({ offer }) => offer);
  }

  authorizePayer() {
    this.apply(snapshot("offered", true));
    this.apply(snapshot("accepted", false));
    this.apply(snapshot("bank_details_sent", true));
  }
}

describe("applyBankPaymentOfferSnapshot", () => {
  it.each([false, true])(
    "closes a losing acceptance even when its timestamp is newer than the offerer's decision (self: %s)",
    (self) => {
      const viewer = self ? me : payer;
      const offered = applyBankPaymentOfferSnapshot(
        emptyBankPaymentOfferState,
        snapshot("offered", self, self ? {} : { from: me }),
        viewer,
        NOW,
      ).state;
      const accepted = applyBankPaymentOfferSnapshot(
        offered,
        snapshot("accepted", !self, {
          from: self ? payer : me,
          sentAt: UnixSeconds.make(START + 2),
        }),
        viewer,
        NOW,
      ).state;
      expect(accepted.offers[0]?.status).toBe("accepted");
      const result = applyBankPaymentOfferSnapshot(
        accepted,
        snapshot("accepted_by_other", self, {
          ...(self ? {} : { from: me }),
          sentAt: UnixSeconds.make(START + 1),
        }),
        viewer,
        NOW,
      );
      expect(result.accepted).toHaveLength(1);
      expect(result.state.offers[0]).toMatchObject({
        status: "accepted_by_other",
        spdPayload: null,
      });
    },
  );

  it("does not create a fabricated outgoing paid offer", () => {
    const book = new Book();
    expect(book.apply(snapshot("bank_paid", false))).toEqual([]);
    expect(book.apply(snapshot("accepted", false))).toEqual([]);
    expect(book.state.offers).toEqual([]);
  });

  it("rejects payer changes to the authorized amount and terms", () => {
    const book = new Book();
    book.authorizePayer();
    for (const overrides of [
      { amountSat: 100_000 },
      { amountText: "5000 CZK" },
      { initiatedAtSec: UnixSeconds.make(START + 999) },
      { offerer: other },
    ]) {
      expect(book.apply(snapshot("bank_paid", false, overrides))).toEqual([]);
    }
    expect(book.apply(snapshot("bank_paid", false))).toHaveLength(1);
  });

  it("does not let a recipient cancel, settle, or replace an offer", () => {
    const book = new Book();
    book.apply(snapshot("offered", true));
    expect(book.apply(snapshot("canceled", false))).toEqual([]);
    expect(book.apply(snapshot("settled", false))).toEqual([]);
    expect(book.apply(snapshot("offered", false))).toEqual([]);
    expect(book.apply(snapshot("accepted", false))).toHaveLength(1);
  });

  it("requires bank details authorization for the specific winning recipient", () => {
    const book = new Book();
    book.authorizePayer();
    book.apply(snapshot("offered", true, { from: other }));
    expect(book.apply(snapshot("bank_paid", false, { from: other }))).toEqual(
      [],
    );
    expect(book.apply(snapshot("bank_paid", false))).toHaveLength(1);
  });

  it("hydrates reverse-order history only once the offerer authorizes its terms and payer", () => {
    const book = new Book();
    const paid = snapshot("bank_paid", false, {
      sentAt: UnixSeconds.make(START + 2),
    });
    expect(book.apply(paid)).toEqual([]);
    expect(book.apply(snapshot("accepted", false))).toEqual([]);
    expect(book.state.pending).toHaveLength(2);
    expect(
      book
        .apply(
          snapshot("bank_details_sent", true, {
            sentAt: UnixSeconds.make(START + 1),
          }),
        )
        .map((offer) => offer.status),
    ).toEqual(["bank_details_sent", "bank_paid"]);
    expect(book.state.pending).toEqual([]);
    expect(book.apply(snapshot("offered", true))).toEqual([]);
  });

  it("does not change original terms in a later authenticated offerer snapshot", () => {
    const book = new Book();
    book.apply(snapshot("offered", true));
    expect(
      book.apply(snapshot("bank_details_sent", true, { amountSat: 9000 })),
    ).toEqual([]);
    expect(
      book.apply(
        snapshot("bank_details_sent", true, {
          initiatedAtSec: UnixSeconds.make(START + 1),
        }),
      ),
    ).toEqual([]);
    expect(book.apply(snapshot("bank_paid", false))).toEqual([]);
    expect(
      book
        .apply(snapshot("bank_details_sent", true))
        .map((offer) => offer.status),
    ).toEqual(["bank_details_sent", "bank_paid"]);
  });

  it("preserves expiry, extension, bank details and currency from the offerer", () => {
    const book = new Book();
    book.apply(
      snapshot("bank_details_sent", true, {
        currency: "CZK",
        expiresAtSec: UnixSeconds.make(START + 60),
        extensionSec: 30,
        spdPayload: "SPD*trusted",
      }),
    );
    expect(
      book.apply(
        snapshot("bank_paid", false, {
          currency: "EUR",
          expiresAtSec: UnixSeconds.make(START + 99_999),
          extensionSec: 99_999,
          spdPayload: "SPD*attacker",
          statusUpdatedAtSec: UnixSeconds.make(START + 99_999),
        }),
      )[0],
    ).toMatchObject({
      bankPaidAtSec: START,
      currency: "CZK",
      expiresAtSec: START + 60,
      extensionSec: 30,
      spdPayload: "SPD*trusted",
      statusUpdatedAtSec: START,
    });
  });

  it("does not let another offerer collide with a grouped offer id", () => {
    const book = new Book();
    book.apply(snapshot("offered", true));
    expect(book.apply(snapshot("canceled", false, { offerer: payer }))).toEqual(
      [],
    );
  });

  it("uses status rank to resolve snapshots with the same timestamp", () => {
    const book = new Book();
    book.apply(snapshot("settled", true));
    expect(book.apply(snapshot("offered", true))).toEqual([]);
    expect(book.state.offers[0]?.status).toBe("settled");
  });

  it("drops snapshots whose phase already expired", () => {
    const book = new Book();
    expect(book.apply(snapshot("offered", true), START + 300)).toEqual([]);
    expect(book.apply(snapshot("offered", true), START + 299)).toHaveLength(1);
  });
});

describe("applyBankPaymentOfferReceipt", () => {
  it.each<"canceled">(["canceled"])(
    "does not reopen a %s thread even when the receipt has a later timestamp",
    (status) => {
      const book = new Book();
      book.authorizePayer();
      const details = book.state.offers[0];
      if (!details) throw new Error("Missing bank details");
      const draft = bankPaymentOfferResponseDraft(
        details,
        "bank_details_sent",
        me,
        START,
      );
      if (!draft) throw new Error("Missing bank-details draft");
      book.apply(snapshot(status, true));

      const result = applyBankPaymentOfferReceipt(
        book.state,
        payer,
        receiptFor(draft, UnixSeconds.make(START + 1)),
      );
      expect(result.state).toBe(book.state);
      expect(result.offer?.status).toBe(status);
    },
  );
});

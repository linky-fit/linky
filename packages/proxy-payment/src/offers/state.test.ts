import { UnixSeconds } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { me, other, payer, snapshot, START } from "../testing/offers";
import { ownBankPaymentOfferExpiries } from "./selectors";
import {
  applyBankPaymentOfferSnapshot,
  emptyBankPaymentOfferState,
  type BankPaymentOfferState,
} from "./state";

class Book {
  state: BankPaymentOfferState = emptyBankPaymentOfferState;

  apply(event: ReturnType<typeof snapshot>) {
    const result = applyBankPaymentOfferSnapshot(this.state, event, me);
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
  it("closes a losing acceptance even when its timestamp is newer than the offerer's decision", () => {
    const book = new Book();
    book.apply(snapshot("offered", true));
    book.apply(
      snapshot("accepted", false, { sentAt: UnixSeconds.make(START + 2) }),
    );
    expect(book.state.offers[0]?.status).toBe("accepted");
    expect(
      book.apply(
        snapshot("accepted_by_other", true, {
          sentAt: UnixSeconds.make(START + 1),
        }),
      ),
    ).toHaveLength(1);
    expect(book.state.offers[0]).toMatchObject({
      status: "accepted_by_other",
      spdPayload: null,
    });
  });

  it("rejects payer changes to the authorized amount and terms", () => {
    const book = new Book();
    book.authorizePayer();
    for (const overrides of [
      { amountSat: 100_000 },
      { fiatAmount: "5000.00" },
      { currency: "EUR" },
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
          currency: "EUR",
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

  it("never times out a transfer report, including one received after expiry", () => {
    const book = new Book();
    book.authorizePayer();
    expect(
      book.apply(
        snapshot("bank_paid", false, { sentAt: UnixSeconds.make(START + 301) }),
      )[0]?.status,
    ).toBe("bank_paid");
    expect(ownBankPaymentOfferExpiries(book.state.offers, me)).toEqual([]);
  });

  it("keeps a late payment report for reconciliation without reopening a cancellation", () => {
    const book = new Book();
    book.authorizePayer();
    book.apply(snapshot("canceled", true));
    book.apply(snapshot("bank_paid", false));
    expect(book.state.offers[0]).toMatchObject({
      status: "canceled",
      bankPaidAtSec: START,
    });
  });

  it.each([true, false])(
    "waits for acceptance and withholds inconsistent instructions (valid = %s)",
    (valid) => {
      const receive = (event: ReturnType<typeof snapshot>) => {
        const result = applyBankPaymentOfferSnapshot(state, event, payer);
        state = result.state;
      };
      let state = emptyBankPaymentOfferState;
      receive(snapshot("offered", false, { from: me }));
      receive(
        snapshot("bank_details_sent", false, {
          from: me,
          ...(valid
            ? {}
            : {
                spdPayload:
                  "SPD*1.0*ACC:CZ6508000000192000145399*AM:999*CC:CZK",
              }),
        }),
      );
      expect(state.offers[0]?.status).toBe("offered");
      receive(snapshot("accepted", true, { from: me }));
      expect(state.offers[0]?.status).toBe("bank_details_sent");
      if (valid) expect(state.offers[0]?.spdPayload).toContain("AM:500*");
      else expect(state.offers[0]?.spdPayload).toBeNull();
    },
  );

  it.each([true, false])(
    "retains a reply crossing an extension (reply first = %s)",
    (first) => {
      const book = new Book();
      for (const [phase, reply] of [
        ["offered", "accepted"],
        ["bank_details_sent", "bank_paid"],
      ] as const) {
        book.apply(snapshot(phase, true));
        const extension = snapshot(phase, true, {
          sentAt: UnixSeconds.make(START + 6),
          expiresAtSec: UnixSeconds.make(START + 360),
        });
        const answer = snapshot(reply, false, {
          sentAt: UnixSeconds.make(START + 5),
        });
        for (const event of first ? [answer, extension] : [extension, answer])
          book.apply(event);
        expect(book.state.offers[0]?.status).toBe(reply);
        expect(book.apply(answer)).toEqual([]);
      }
    },
  );

  it.each([true, false])(
    "gives the payer's extension to the invitation, acceptance and selection (extension first = %s)",
    (first) => {
      const book = new Book();
      const deadline = () => book.state.offers[0]?.expiresAtSec;
      const extended = (extraSec: number) =>
        snapshot("extended", false, {
          expiresAtSec: UnixSeconds.make(START + 300 + extraSec),
        });
      const steps = [
        snapshot("offered", true),
        snapshot("accepted", false),
        snapshot("bank_details_sent", true),
      ];
      steps.forEach((step, index) => {
        const extension = extended(60 * (index + 1));
        for (const event of first ? [extension, step] : [step, extension])
          book.apply(event);
        expect(book.state.offers[0]?.status).toBe(step.status);
        expect(deadline()).toBe(START + 300 + 60 * (index + 1));
      });
      expect(book.apply(extended(30))).toEqual([]);
      expect(deadline()).toBe(START + 480);
      book.apply(snapshot("canceled", true));
      book.apply(extended(600));
      expect(book.state.offers[0]).toMatchObject({
        status: "canceled",
        expiresAtSec: null,
      });
    },
  );

  it("retains a payment report when a different payer's closure arrived before selection", () => {
    const book = new Book();
    book.apply(snapshot("canceled", true, { from: other }));
    book.apply(snapshot("bank_paid", false));
    book.apply(snapshot("bank_details_sent", true));
    book.apply(snapshot("canceled", true));
    expect(book.state.offers.find((o) => o.peer === payer)).toMatchObject({
      status: "canceled",
      bankPaidAtSec: START,
    });
  });

  it("keeps invitations and closures scoped to each offerer sharing an id", () => {
    const book = new Book();
    book.apply(snapshot("offered", true));
    for (const from of [payer, other])
      book.apply(snapshot("offered", false, { from, offerer: from }));
    book.apply(snapshot("canceled", false, { offerer: payer }));
    expect(new Set(book.state.offers.map((o) => o.offerId)).size).toBe(3);
    expect(
      book.state.offers.find((o) => o.offererPublicKey === me)?.status,
    ).toBe("offered");
  });

  it("keeps a closure when the invitation arrives later with the same timestamp", () => {
    const book = new Book();
    book.apply(snapshot("settled", true));
    expect(book.apply(snapshot("offered", true))).toEqual([]);
    expect(book.state.offers[0]?.status).toBe("settled");
  });

  it("retains expired selection evidence for backfill and never reopens a cancellation", () => {
    const book = new Book();
    book.apply(snapshot("canceled", true));
    book.apply(snapshot("bank_details_sent", true));
    expect(book.state.offers[0]).toMatchObject({
      status: "canceled",
      bankDetailsSentAtSec: START,
    });
  });
});

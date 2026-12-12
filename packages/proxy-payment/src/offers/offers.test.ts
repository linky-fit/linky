import * as L from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { expect, it } from "vitest";
import * as O from "./offers";

const pk = () => makeIdentity().pubkey;
const [me, payer, other] = [pk(), pk(), pk()];
const START = L.UnixSeconds.make(1_800_000_000);
const NOW = START + 10;
const at = (d: number) => L.UnixSeconds.make(START + d);
let seq = 0;
const id = () => L.RumorId.make((++seq).toString(16).padStart(64, "0"));
const snap = O.applyBankPaymentOfferSnapshot;
const steps = O.bankPaymentOfferResponderSteps;
const work = O.hasPendingBankPaymentOfferResponderWork;
const draft = O.bankPaymentOfferResponseDraft;
const applyR = O.applyBankPaymentOfferReceipt;
const pick = O.bankPaymentOfferDetailsRecipient;
const EMPTY = O.emptyBankPaymentOfferState;
const N = null;
const BOTH = ["bank_details_sent", "bank_paid"];

type Ev = L.BankOfferInboxEvent;
type Status = L.BankOfferStatus;
type State = O.BankPaymentOfferState;
type Pin = O.BankPaymentOfferDetailsPin | null;
type Ov = Partial<
  Omit<ConstructorParameters<typeof L.BankOfferSnapshotReceived>[0], "_tag">
>;
const N1 = { bankPaidAtSec: N, clientId: N, currency: N, expiresAtSec: N };
const N2 = { extensionSec: N, spdPayload: N, offerer: me, text: "offer" };
const N3 = { amountSat: 1000, amountText: "500 CZK", initiatedAtSec: START };
const N4 = { offerId: L.BankOfferId.make("offer-1"), sentAt: START };
const BASE = { ...N1, ...N2, ...N3, ...N4, statusUpdatedAtSec: START };
const s = (status: Status, self: boolean, ov: Ov = {}): Ev => {
  const f = { ...BASE, snapshotId: id(), status, ...ov };
  const peer = ov.from ?? payer;
  return self
    ? new L.OwnBankOfferSnapshotConfirmed({ ...f, to: peer })
    : new L.BankOfferSnapshotReceived({ ...f, from: peer });
};
const w = (h: string) =>
  new L.WrapDelivery({
    acceptedBy: [],
    rejectedBy: [],
    wrapId: L.WrapId.make(h.repeat(32)),
  });
const two = (...evs: Ev[]) =>
  [s("offered", true), s("offered", true, { from: other }), ...evs].reduce(
    (st, ev) => snap(st, ev, me, START + 1).state,
    EMPTY,
  ).offers;

class Book {
  state: State = EMPTY;
  go(st: Status, self: boolean, ov?: Ov, now = NOW) {
    const r = snap(this.state, s(st, self, ov), me, now);
    this.state = r.state;
    return r.accepted.map(({ offer }) => offer);
  }
  no(st: Status, self: boolean, ov?: Ov, now = NOW) {
    expect(this.go(st, self, ov, now)).toEqual([]);
  }
  st(st: Status, self: boolean, ov?: Ov) {
    return this.go(st, self, ov).map((o) => o.status);
  }
  auth() {
    this.go("offered", true);
    this.go("accepted", false);
    this.go("bank_details_sent", true);
  }
}

it.each([false, true])("closes losing acceptance (self: %s)", (self) => {
  const viewer = self ? me : payer;
  const run = (st: State, ev: Ev) => snap(st, ev, viewer, NOW);
  const fm = self ? {} : { from: me };
  const s1 = run(EMPTY, s("offered", self, fm)).state;
  const acc = s("accepted", !self, { from: self ? payer : me, sentAt: at(2) });
  const s2 = run(s1, acc).state;
  expect(s2.offers[0]?.status).toBe("accepted");
  const r = run(s2, s("accepted_by_other", self, { ...fm, sentAt: at(1) }));
  expect(r.accepted).toHaveLength(1);
  expect(r.state.offers[0]?.status).toBe("accepted_by_other");
  expect(r.state.offers[0]?.spdPayload).toBeNull();
});

it("enforces auth, immutability, pending replay, expiry, and receipts", () => {
  const fab = new Book();
  fab.no("bank_paid", false);
  fab.no("accepted", false);
  expect(fab.state.offers).toEqual([]);
  const b = new Book();
  b.auth();
  const b1: Ov[] = [{ amountSat: 100_000 }, { amountText: "5000 CZK" }];
  const b2: Ov[] = [{ initiatedAtSec: at(999) }, { offerer: other }];
  for (const ov of [...b1, ...b2]) b.no("bank_paid", false, ov);
  b.go("offered", true, { from: other });
  b.no("bank_paid", false, { from: other });
  expect(b.go("bank_paid", false)).toHaveLength(1);
  const role = new Book();
  role.go("offered", true);
  for (const st of ["canceled", "settled", "offered"] as const)
    role.no(st, false);
  role.no("canceled", false, { offerer: payer });
  expect(role.go("accepted", false)).toHaveLength(1);
  const rev = new Book();
  rev.no("bank_paid", false, { sentAt: at(2) });
  rev.no("accepted", false);
  expect(rev.state.pending).toHaveLength(2);
  expect(rev.st("bank_details_sent", true, { sentAt: at(1) })).toEqual(BOTH);
  expect(rev.state.pending).toEqual([]);
  rev.no("offered", true);
  const imm = new Book();
  imm.go("offered", true);
  imm.no("bank_details_sent", true, { amountSat: 9000 });
  imm.no("bank_details_sent", true, { initiatedAtSec: at(1) });
  imm.no("bank_paid", false);
  expect(imm.st("bank_details_sent", true)).toEqual(BOTH);
  const keep = new Book();
  const t0 = { currency: "CZK", expiresAtSec: at(60), extensionSec: 30 };
  const trusted = { ...t0, spdPayload: "SPD*trusted" };
  keep.go("bank_details_sent", true, trusted);
  const e0 = {
    currency: "EUR",
    expiresAtSec: at(99_999),
    extensionSec: 99_999,
  };
  const e1 = { spdPayload: "SPD*attacker", statusUpdatedAtSec: at(99_999) };
  expect(keep.go("bank_paid", false, { ...e0, ...e1 })[0]).toMatchObject({
    ...trusted,
    bankPaidAtSec: START,
    statusUpdatedAtSec: START,
  });
  const rank = new Book();
  rank.go("settled", true);
  rank.no("offered", true);
  expect(rank.state.offers[0]?.status).toBe("settled");
  const exp = new Book();
  exp.no("offered", true, {}, START + 300);
  expect(exp.go("offered", true, {}, START + 299)).toHaveLength(1);
  const rcpt = new Book();
  rcpt.auth();
  const d = draft(rcpt.state.offers[0]!, "bank_details_sent", me, START)!;
  rcpt.go("canceled", true);
  const sentAt = at(1);
  const receipt = new L.BankOfferReceipt({
    clientId: d.clientId ?? L.ClientId.make("client"),
    content: O.bankOfferContentFromSnapshot({
      ...d,
      statusUpdatedAtSec: sentAt,
    }),
    offerId: d.offerId,
    recipientCopy: w("11"),
    rumorId: id(),
    selfCopy: w("33"),
    sentAt,
    status: d.status,
  });
  const r = applyR(rcpt.state, payer, receipt);
  expect(r.state).toBe(rcpt.state);
  expect(r.offer?.status).toBe("canceled");
});

it("picks earliest acceptance, honors stale winner, and respects pin", () => {
  const a1 = s("accepted", false, { from: other, sentAt: at(2) });
  const first = two(a1, s("accepted", false, { sentAt: at(3) }));
  const [s1] = steps(first, me);
  expect(s1).toMatchObject({ ended: false, winner: N });
  expect(s1?.candidate?.peer).toBe(other);
  expect(s1?.losers.map((o) => o.peer)).toEqual([payer]);
  expect(work(first, me, START + 4)).toBe(true);
  expect(work(first, me, START + 400)).toBe(false);
  const stale = two(
    s("accepted", false, { sentAt: at(5) }),
    s("bank_details_sent", true, { sentAt: at(3) }),
    s("accepted", false, { from: other, sentAt: at(4) }),
  );
  const p0 = stale.find((o) => o.peer === payer);
  expect(p0?.bankDetailsSentAtSec).toBe(START + 3);
  expect(p0?.status).toBe("accepted");
  const [s2] = steps(stale, me);
  expect(s2?.winner?.peer).toBe(payer);
  expect(s2?.candidate).toBeNull();
  expect(s2?.losers.map((o) => o.peer)).toEqual([other]);
  expect(work(stale, me, START + 6)).toBe(false);
  const rec = (o: State["offers"], p: Pin) =>
    pick(steps(o, me)[0]!, p)?.peer ?? N;
  const last = payer.localeCompare(other) < 0 ? other : payer;
  const both = two(a1, s("accepted", false, { sentAt: at(2) }));
  expect(rec(both, { delivered: false, peer: last })).toBe(last);
  expect(rec(both, { delivered: true, peer: last })).toBeNull();
  const ev = two(
    s("accepted", false, { sentAt: at(2) }),
    a1,
    s("bank_details_sent", true, { sentAt: at(3) }),
  );
  expect(rec(ev, N)).toBeNull();
  expect(rec(ev, { delivered: false, peer: other })).toBeNull();
});

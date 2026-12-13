import * as LS from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { AtomRegistry } from "@linky-fit/linkstr-react";
import { useBankPaymentOffers } from "@linky-fit/linky-core/react/messages";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages";
import { platformAtom, sessionAtom } from "@linky-fit/linky-core/state/session";
import { createLinkyBankPaymentOfferEvent as mkEvent } from "@linky-fit/linky-core/testing/index";
import type { LocalNostrMessage } from "@linky-fit/linky-core/utils";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import { Exit } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { nip19 } from "nostr-tools";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, unmountAll } from "../../test/render";
import { signedInSession, testPlatformPorts } from "../../test/webAppRegistry";
import { makeWebLocks } from "../../test/webLocks";
import * as Storage from "../platform/browserStorage.web";
const { sendMock } = vi.hoisted(() => ({
  sendMock:
    vi.fn<
      (d: LS.BankOfferDraft) => Promise<Exit.Exit<LS.BankOfferReceipt, Error>>
    >(),
}));
vi.mock("@linky-fit/linkstr-react", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ sendBankOffer: sendMock }),
}));
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const owner = makeIdentity();
const [O, R, S] = [owner.pubkey, makeIdentity().pubkey, makeIdentity().pubkey];
const OID = LS.BankOfferId.make("offer-1");
const NOW = 1_730_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK";
const OWN = new Set<LS.BankOfferStatus>([
  "offered",
  "bank_details_sent",
  "accepted_by_other",
  "canceled",
  "settled",
]);
const DONE = ["bank_details_sent", "accepted_by_other"];
let seq = 0;
const rid = () => LS.RumorId.make((++seq).toString(16).padStart(64, "0"));
type Spec = readonly [LS.BankOfferStatus, LS.Pubkey?, number?];
const BOTH: readonly Spec[] = [["offered"], ["offered", S]];
const snap = ([status, peer = R, sentAt = NOW]: Spec) => {
  const ts = LS.UnixSeconds.make(sentAt);
  const f = {
    snapshotId: rid(),
    offerId: OID,
    offerer: O,
    status,
    amountText: "250 Kč",
    amountSat: 100,
    initiatedAtSec: LS.UnixSeconds.make(NOW),
    statusUpdatedAtSec: ts,
    sentAt: ts,
    text: null,
    bankPaidAtSec: null,
    expiresAtSec: null,
    extensionSec: null,
    spdPayload: null,
    currency: null,
    clientId: null,
  };
  return OWN.has(status)
    ? new LS.OwnBankOfferSnapshotConfirmed({ ...f, to: peer })
    : new LS.BankOfferSnapshotReceived({ ...f, from: peer });
};
const del = (h: string) =>
  new LS.WrapDelivery({
    acceptedBy: [],
    rejectedBy: [],
    wrapId: LS.WrapId.make(h.repeat(32)),
  });
const receipt = (d: LS.BankOfferDraft) => {
  const sentAt = d.sentAt ?? LS.UnixSeconds.make(Math.floor(Date.now() / 1000));
  const clientId = d.clientId ?? LS.ClientId.make("sent-client");
  return new LS.BankOfferReceipt({
    clientId,
    offerId: d.offerId,
    recipientCopy: del("11"),
    rumorId: rid(),
    selfCopy: del("33"),
    sentAt,
    status: d.status,
    content: mkEvent({
      amountText: d.amountText,
      amountSat: d.amountSat ?? null,
      clientId,
      createdAt: sentAt,
      offerId: d.offerId,
      recipientPublicKey: d.to,
      senderPublicKey: O,
      spdPayload: d.spdPayload ?? null,
      status: d.status,
    }).content,
  });
};
const setup = async (rem = false) => {
  if (rem)
    await Storage.rememberBankPaymentOfferSpdPayload({
      offerId: OID,
      ownerPubkey: O,
      spdPayload: SPD,
    });
  let val: ReturnType<typeof useBankPaymentOffers> | undefined;
  const nsec = nip19.nsecEncode(owner.secretKey);
  const reg = AtomRegistry.make({
    initialValues: [
      [
        contactsAtom,
        [
          { id: "contact-1", npub: LS.encodeNpub(R) },
          { id: "contact-2", npub: LS.encodeNpub(S) },
        ],
      ],
      [sessionAtom, signedInSession({ nsec })],
      [platformAtom, testPlatformPorts()],
    ],
  });
  const H = () => {
    const o = useBankPaymentOffers({
      active: true,
      currentNsec: nsec,
      setStatus: vi.fn(),
      storage: Storage.webBankPaymentOfferStorage,
      t: (k) => k,
    });
    useEffect(() => {
      val = o;
    }, [o]);
    return null;
  };
  await render(<H />, reg);
  return () => {
    if (!val) throw new Error("hook did not render");
    return { ...val, msgs: reg.get(bankPaymentOfferMessagesAtom) };
  };
};
// fake-indexeddb runs on real macrotasks, which fake timers leave alone.
const settle = () =>
  act(async () => {
    for (let i = 0; i < 100; i++)
      await new Promise<void>((r) => setImmediate(r));
  });
const push = async (
  cur: Awaited<ReturnType<typeof setup>>,
  specs: readonly Spec[],
  wait = true,
) => {
  await act(async () =>
    specs.forEach((s) => cur().applyBankPaymentOfferSnapshot(snap(s))),
  );
  if (wait) await settle();
};
const tick30s = async () => (
  await act(async () => vi.advanceTimersByTimeAsync(30_000)),
  await settle()
);
const pairs = () => sendMock.mock.calls.map(([d]) => [d.status, d.to]);
const statuses = (c: Awaited<ReturnType<typeof setup>>) =>
  c().msgs.map((m) => decodeBankPaymentOffer(m.content)?.status);
describe("useBankPaymentOffers", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
    vi.setSystemTime(NOW * 1000);
    localStorage.clear();
    vi.stubGlobal("indexedDB", new IDBFactory());
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: makeWebLocks(),
    });
    sendMock.mockImplementation(async (d) => Exit.succeed(receipt(d)));
  });
  afterEach(
    () => (
      vi.useRealTimers(),
      vi.unstubAllGlobals(),
      sendMock.mockReset(),
      localStorage.clear()
    ),
  );
  it("ignores persisted chat snapshots after reload", async () => {
    const forged: LocalNostrMessage = {
      contactId: "contact-1",
      content: mkEvent({
        amountText: "250 Kč",
        clientId: "contact-1-bank_paid",
        createdAt: NOW,
        offerId: "offer-1",
        recipientPublicKey: R,
        senderPublicKey: O,
        status: "bank_paid",
      }).content,
      createdAtSec: NOW,
      direction: "out",
      id: "contact-1-bank_paid",
      pubkey: O,
      rumorId: null,
      wrapId: "wrap-1",
    };
    const cur = await setup();
    eq(
      [cur().msgs, cur().getBankPaymentOfferForSettlement(forged)],
      [[], null],
    );
    await act(async () => {
      for (const s of ["settled", "bank_details_sent"] as const)
        eq(
          await cur().respondToBankPaymentOfferWithGroupState(forged, s),
          false,
        );
    });
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("settles only the current authenticated thread of the signed-in offerer", async () => {
    const cur = await setup();
    const get = (m: LocalNostrMessage) =>
      cur().getBankPaymentOfferForSettlement(m);
    await push(
      cur,
      [["offered"], ["accepted"], ["bank_details_sent"], ["bank_paid"]],
      false,
    );
    const [paid] = cur().msgs;
    if (!paid) throw new Error("missing paid offer");
    expect(get(paid)).toMatchObject({ peer: R, status: "bank_paid" });
    eq(
      get({ ...paid, content: paid.content.replace("250", "25000") })
        ?.amountText,
      "250 Kč",
    );
    eq(get({ ...paid, contactId: "contact-2" }), null);
    await push(cur, [["canceled", R, NOW + 1]], false);
    eq([get(paid), cur().isBankPaymentOfferCanceled(OID)], [null, true]);
  });
  it("sends bank details once and tells the other recipient", async () => {
    const cur = await setup(true);
    await push(cur, [...BOTH, ["accepted"]]);
    eq(pairs(), [
      ["bank_details_sent", R],
      ["accepted_by_other", S],
    ]);
    eq(sendMock.mock.calls[0]?.[0].spdPayload, SPD);
    eq(
      (
        await Storage.readBankPaymentOfferSpdRecord({
          offerId: OID,
          ownerPubkey: O,
        })
      )?.pin,
      { delivered: true, peer: R },
    );
    eq(statuses(cur), DONE);
    await tick30s();
    expect(sendMock).toHaveBeenCalledTimes(2);
  });
  it("pins the first attempted recipient across failure, reorder, and reload", async () => {
    sendMock.mockImplementation(async (d) =>
      d.status === "bank_details_sent"
        ? Exit.fail(new Error("acknowledgment lost"))
        : Exit.succeed(receipt(d)),
    );
    const cur = await setup(true);
    await push(cur, [...BOTH, ["accepted", R, NOW + 2]]);
    await push(cur, [["accepted", S, NOW + 1]]);
    const attempts = () =>
      sendMock.mock.calls
        .filter(([d]) => d.status === "bank_details_sent")
        .map(([d]) => d.to);
    expect(attempts().length).toBeGreaterThan(0);
    eq(new Set(attempts()), new Set([R]));
    await unmountAll();
    const reloaded = await setup();
    await push(
      reloaded,
      [...BOTH, ["accepted", S, NOW + 1], ["accepted", R, NOW + 2]],
      false,
    );
    sendMock.mockImplementation(async (d) => Exit.succeed(receipt(d)));
    await settle();
    await tick30s();
    eq([new Set(attempts()), statuses(reloaded)], [new Set([R]), DONE]);
  });
  it.each([
    [
      "ignores legacy sent markers without detailsSent",
      true,
      [["offered"], ["accepted"]],
    ],
    [
      "sends nothing without this device's record",
      false,
      [...BOTH, ["accepted"]],
    ],
  ] as const)("%s", async (_name, legacy, specs) => {
    if (legacy)
      localStorage.setItem(
        "linky.bank_payment_offer_spd.v1.offer-1",
        JSON.stringify({
          createdAtSec: NOW,
          ownerPubkey: O,
          sentCandidateKeys: [`offer-1:${R}`],
          spdPayload: SPD,
        }),
      );
    const cur = await setup();
    await push(cur, specs);
    await tick30s();
    expect(sendMock).not.toHaveBeenCalled();
  });
  it("after a crash, resends only to the pinned payer whose self copy landed", async () => {
    await Storage.rememberBankPaymentOfferSpdPayload({
      offerId: OID,
      ownerPubkey: O,
      spdPayload: SPD,
    });
    await Storage.reserveBankPaymentOfferBankDetails({
      offerId: OID,
      ownerPubkey: O,
      peer: S,
    });
    const cur = await setup();
    await push(cur, [
      ...BOTH,
      ["accepted"],
      ["accepted", S],
      ["bank_details_sent", S, NOW + 1],
    ]);
    eq(pairs(), [
      ["bank_details_sent", S],
      ["accepted_by_other", R],
    ]);
    await tick30s();
    expect(sendMock).toHaveBeenCalledTimes(2);
  });
});

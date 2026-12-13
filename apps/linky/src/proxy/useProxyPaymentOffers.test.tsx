import * as LS from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import {
  linkstrConfigAtom,
  wrapInboxCaughtUpAtom,
} from "@linky-fit/linkstr-react";
import * as Relay from "@linky-fit/linkstr-react/testing";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import { bankPaymentOfferStateAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import * as AppReg from "@linky-fit/linky-core/testing/appRegistry";
import {
  bankPaymentOfferStaggerQueue,
  type BankOfferStatus,
} from "@linky-fit/proxy-payment";
import { Effect } from "effect";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, unmountAll } from "../../test/render";
import { makeKvBankPaymentOfferStorage } from "../platform/kvBankPaymentOfferStorage";
import { useProxyPaymentOffers } from "./useProxyPaymentOffers";

const [offerer, p1, p2] = [
  Relay.makeIdentity(),
  Relay.makeIdentity(),
  Relay.makeIdentity(),
];
const offerId = LS.BankOfferId.make("offer-while-away");
const NOW = Math.floor(Date.now() / 1000);
const noop = () => {};
const nw = () => NO_WRITE;
const STUB = {
  advanceContactPeerSeen: nw,
  appendLocalNostrMessage: () => ({ id: "message", written: NO_WRITE }),
  appendLocalNostrReaction: () => ({ id: "reaction", written: NO_WRITE }),
  applyAppMessage: nw,
  contacts: [] as const,
  formatDisplayedAmountText: String,
  getPeerSeenWindow: () => null,
  knownReactionKeysRef: { current: new Set<string>() },
  latestMessages: () => [],
  logPayStep: noop,
  markLocalNostrMessageDeleted: nw,
  maybeShowPwaNotification: () => Promise.resolve(),
  messagesVisibleSinceSec: null,
  nostrMessagesLocal: [] as const,
  nostrReactionsLocal: [] as const,
  onOpenInboxMessageToast: noop,
  pushToast: noop,
  recordSentSeenReceipt: () => false,
  route: { kind: "none" } as const,
  softDeleteLocalNostrReactionsByWrapIds: nw,
  storeRetractedReaction: nw,
  t: (k: string) => k,
  updateLocalNostrMessage: nw,
  updateLocalNostrReaction: nw,
  writtenOf: nw,
};

afterEach(() => vi.useRealTimers());

const wrap = async (
  author: LS.LinkstrIdentityService,
  to: LS.Pubkey,
  status: BankOfferStatus,
  init: number,
  sentAt: number,
) => {
  const pub: Relay.PublishedEvent[] = [];
  await LS.runLinkstr(
    {
      secretKey: author.secretKey,
      readRelays: [Relay.relayA],
      writeRelays: [Relay.relayA],
      transport: Relay.fakeTransportLayer(pub, []),
    },
    Effect.flatMap(LS.BankOffers, (o) =>
      o.send(
        new LS.BankOfferDraft({
          to,
          offerId,
          offerer: offerer.pubkey,
          status,
          amountText: "250 CZK",
          text: "Can you pay this for me?",
          amountSat: 4200,
          initiatedAtSec: LS.UnixSeconds.make(init),
          sentAt: LS.UnixSeconds.make(sentAt),
        }),
      ),
    ),
  );
  const w = pub.find((e) => recipientOf(e) === offerer.pubkey);
  if (!w) throw new Error("no copy for offerer");
  return w;
};

const pair = async (t0: number, t1: number) => [
  await wrap(offerer, p1.pubkey, "offered", t0, t0),
  await wrap(p1, offerer.pubkey, "accepted", t0, t1),
];

const Probe = ({
  storage,
}: {
  readonly storage: ReturnType<typeof makeKvBankPaymentOfferStorage>;
}) => {
  const nsec = LS.encodeNsec(offerer.secretKey);
  const offers = useProxyPaymentOffers({
    networkEnabled: true,
    currentNsec: nsec,
    setStatus: noop,
    storage,
    t: (k) => k,
  });
  useLinkstrInboxSync({
    ...STUB,
    kv: AppReg.memoryKvPorts().ports.kv,
    applyBankPaymentOfferSnapshot: offers.applyBankPaymentOfferSnapshot,
    currentNsec: nsec,
    enabled: true,
  });
  return null;
};

const runOfferer = async (
  storage: ReturnType<typeof makeKvBankPaymentOfferStorage>,
  backfill: readonly Relay.PublishedEvent[],
  beforeEose: () => void = noop,
) => {
  const pub: Relay.PublishedEvent[] = [];
  const subs: Relay.FakeSubscription[] = [];
  const reg = AppReg.makeTestAppRegistry({
    ports: AppReg.memoryKvPorts().ports,
    session: AppReg.signedInSession({ nsec: LS.encodeNsec(offerer.secretKey) }),
  });
  reg.set(
    linkstrConfigAtom,
    Relay.configWith(offerer, Relay.fakeTransportLayer(pub, subs)),
  );
  await render(<Probe storage={storage} />, reg);
  await act(async () => {
    await expect.poll(() => subs).toHaveLength(1);
    for (const w of backfill) subs[0]?.onEvent(w);
    await expect
      .poll(() => reg.get(bankPaymentOfferStateAtom).offers)
      .not.toHaveLength(0);
    beforeEose();
    subs[0]?.eose();
    await expect.poll(() => reg.get(wrapInboxCaughtUpAtom)).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
  });
  const statuses = reg
    .get(bankPaymentOfferStateAtom)
    .offers.map(({ status }) => status);
  await unmountAll();
  reg.dispose();
  return {
    statuses,
    sentTo: (pk: LS.Pubkey) => pub.filter((e) => recipientOf(e) === pk),
  };
};

describe("proxy offer watchers after the app was away", () => {
  it("skips next staggered payer when first payer accepted while away", async () => {
    const storage = makeKvBankPaymentOfferStorage(
      AppReg.memoryKvPorts().ports.kv,
    );
    const q = bankPaymentOfferStaggerQueue({
      amountSat: 4200,
      amountText: "250 CZK",
      currency: null,
      delaySec: 10,
      firstSentAtSec: NOW - 60,
      offerId,
      ownerPubkey: offerer.pubkey,
      peers: [p2.pubkey],
    });
    if (!q) throw new Error("no stagger queue");
    storage.rememberBankPaymentOfferStaggerQueue(q);
    const res = await runOfferer(storage, await pair(NOW - 60, NOW - 30));
    expect(res.statuses).toEqual(["accepted"]);
    expect(res.sentTo(p2.pubkey)).toEqual([]);
    expect(storage.readBankPaymentOfferStaggerRecords(offerer.pubkey)).toEqual(
      [],
    );
  });

  it("cancels expired acceptance before inbox catch-up without sending bank details", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    const storage = makeKvBankPaymentOfferStorage(
      AppReg.memoryKvPorts().ports.kv,
    );
    await storage.rememberBankPaymentOfferSpdPayload({
      offerId,
      ownerPubkey: offerer.pubkey,
      singleTabRiskAccepted: true,
      spdPayload: "SPD*1.0*ACC:CZ5855000000001265098001*AM:250.00*CC:CZK",
    });
    const res = await runOfferer(
      storage,
      await pair(NOW - 290, NOW - 250),
      () => vi.setSystemTime((NOW + 60) * 1000),
    );
    expect(res.statuses).toEqual(["canceled"]);
    expect(res.sentTo(p1.pubkey)).toHaveLength(1);
  });
});

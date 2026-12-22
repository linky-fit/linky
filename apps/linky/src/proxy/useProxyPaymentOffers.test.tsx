import { formatChatMessagePreviewText } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { en } from "@linky-fit/linky-core/i18n/en";
import { installDistribution } from "@linky-fit/linky-core/platform/features";
import {
  BankOfferDraft,
  BankOfferId,
  BankOffers,
  encodeNsec,
  runLinkstr,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type { LinkstrIdentityService, Pubkey } from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import {
  linkstrConfigAtom,
  RegistryContext,
  wrapInboxCaughtUpAtom,
} from "@linky-fit/linkstr-react";
import {
  configWith,
  fakeTransportLayer,
  makeIdentity,
  relayA,
} from "@linky-fit/linkstr-react/testing";
import type {
  FakeSubscription,
  PublishedEvent,
} from "@linky-fit/linkstr-react/testing";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import {
  bankOfferCommandsAtom,
  bankPaymentOfferMessagesAtom,
  bankPaymentOfferStateAtom,
} from "@linky-fit/linky-core/state/messages/bankOffers";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { bankPaymentOfferStaggerQueue } from "@linky-fit/proxy-payment";
import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import { Effect } from "effect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeKvBankPaymentOfferStorage } from "../platform/kvBankPaymentOfferStorage";
import { useProxyPaymentOffers } from "./useProxyPaymentOffers";

const offerer = makeIdentity();
const firstPayer = makeIdentity();
const secondPayer = makeIdentity();
const offerId = BankOfferId.make("offer-while-away");
const NOW = Math.floor(Date.now() / 1000);

beforeEach(() => {
  installDistribution("web");
});

afterEach(() => {
  vi.useRealTimers();
});

/** A snapshot of the offer published through linkstr, as the copy addressed to `recipient`. */
const snapshotWrap = async (
  author: LinkstrIdentityService,
  to: Pubkey,
  recipient: Pubkey,
  status: BankOfferStatus,
  initiatedAtSec: number,
  sentAt: number,
): Promise<PublishedEvent> => {
  const published: Array<PublishedEvent> = [];
  await runLinkstr(
    {
      secretKey: author.secretKey,
      readRelays: [relayA],
      writeRelays: [relayA],
      transport: fakeTransportLayer(published, []),
    },
    Effect.flatMap(BankOffers, (offers) =>
      offers.send(
        new BankOfferDraft({
          to,
          offerId,
          offerer: offerer.pubkey,
          status,
          amountText: "250 CZK",
          text: "Can you pay this for me?",
          amountSat: 4200,
          initiatedAtSec: UnixSeconds.make(initiatedAtSec),
          sentAt: UnixSeconds.make(sentAt),
        }),
      ),
    ),
  );
  const wrap = published.find((event) => recipientOf(event) === recipient);
  if (wrap === undefined) throw new Error("no copy for the recipient");
  return wrap;
};

/** The offer to the first payer and that payer's acceptance, as the offerer's inbox receives them. */
const offerAndAcceptance = async (offeredAt: number, acceptedAt: number) => ({
  offered: await snapshotWrap(
    offerer,
    firstPayer.pubkey,
    offerer.pubkey,
    "offered",
    offeredAt,
    offeredAt,
  ),
  accepted: await snapshotWrap(
    firstPayer,
    offerer.pubkey,
    offerer.pubkey,
    "accepted",
    offeredAt,
    acceptedAt,
  ),
});

interface ProbeProps {
  readonly identity: LinkstrIdentityService;
  readonly networkEnabled: boolean;
  readonly storage: ReturnType<typeof makeKvBankPaymentOfferStorage>;
}

/** The inbox consumer and offer watchers, wired as `MessagesSync` wires them. */
const Probe = ({ identity, networkEnabled, storage }: ProbeProps) => {
  const nsec = encodeNsec(identity.secretKey);
  const offers = useProxyPaymentOffers({
    networkEnabled,
    currentNsec: nsec,
    setStatus: () => {},
    storage,
    t: (key) => key,
  });
  const { ports } = memoryKvPorts();
  useLinkstrInboxSync({
    kv: ports.kv,
    advanceContactPeerSeen: () => NO_WRITE,
    appendLocalNostrMessage: () => ({ id: "message", written: NO_WRITE }),
    appendLocalNostrReaction: () => ({ id: "reaction", written: NO_WRITE }),
    applyAppMessage: () => NO_WRITE,
    applyGroupMessage: () => NO_WRITE,
    applyBankPaymentOfferSnapshot: offers.applyBankPaymentOfferSnapshot,
    contacts: [],
    currentNsec: nsec,
    enabled: networkEnabled,
    formatDisplayedAmountText: String,
    getPeerSeenWindow: () => null,
    logPayStep: () => {},
    maybeShowPwaNotification: () => Promise.resolve(),
    messagesVisibleSinceSec: null,
    latestMessages: () => [],
    nostrMessagesLocal: [],
    knownReactionKeysRef: { current: new Set() },
    nostrReactionsLocal: [],
    onOpenInboxMessageToast: () => {},
    pushToast: () => {},
    recordSentSeenReceipt: () => false,
    markLocalNostrMessageDeleted: () => NO_WRITE,
    route: { kind: "none" },
    softDeleteLocalNostrReactionsByWrapIds: () => NO_WRITE,
    storeRetractedReaction: () => NO_WRITE,
    t: (key) => key,
    updateLocalNostrMessage: () => NO_WRITE,
    updateLocalNostrReaction: () => NO_WRITE,
    writtenOf: () => NO_WRITE,
  });
  return null;
};

/** The app on one device; each open of the inbox replays what the relay holds then. */
const startDevice = async (
  storage: ReturnType<typeof makeKvBankPaymentOfferStorage>,
  identity = offerer,
) => {
  const published: Array<PublishedEvent> = [];
  const subscriptions: Array<FakeSubscription> = [];
  const { ports } = memoryKvPorts();
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: encodeNsec(identity.secretKey) }),
  });
  registry.set(
    linkstrConfigAtom,
    configWith(identity, fakeTransportLayer(published, subscriptions)),
  );
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const show = (networkEnabled: boolean) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Probe
            identity={identity}
            networkEnabled={networkEnabled}
            storage={storage}
          />
        </RegistryContext.Provider>,
      ),
    );
  return {
    registry,
    sentTo: (pubkey: Pubkey) =>
      published.filter((event) => recipientOf(event) === pubkey),
    statuses: () =>
      registry
        .get(bankPaymentOfferStateAtom)
        .offers.map(({ status }) => status),
    /** Opens the inbox, serves `backfill`, runs `beforeEose` and waits until the inbox caught up. */
    open: async (
      backfill: ReadonlyArray<PublishedEvent>,
      beforeEose: () => void = () => {},
    ) => {
      const before = [...subscriptions];
      await show(true);
      await act(async () => {
        await expect
          .poll(() => subscriptions.filter((sub) => !before.includes(sub)))
          .toHaveLength(1);
        const [subscription] = subscriptions.filter(
          (sub) => !before.includes(sub),
        );
        for (const wrap of backfill) subscription?.onEvent(wrap);
        await expect
          .poll(() => registry.get(bankPaymentOfferStateAtom).offers)
          .not.toHaveLength(0);
        beforeEose();
        subscription?.eose();
        await expect.poll(() => registry.get(wrapInboxCaughtUpAtom)).toBe(true);
        // Lets every watcher that turned active run its pass.
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
    },
    background: async () => {
      await show(false);
      await act(() => expect.poll(() => subscriptions).toHaveLength(0));
    },
    stop: async () => {
      await act(async () => root.unmount());
      registry.dispose();
    },
  };
};

describe("the proxy payment offer watchers after the app was away", () => {
  it("keeps the same incoming offer actionable on another device after TestFlight displays it", async () => {
    const wrap = await snapshotWrap(
      offerer,
      firstPayer.pubkey,
      firstPayer.pubkey,
      "offered",
      NOW,
      NOW,
    );
    for (const source of ["testFlight", "android"] as const) {
      installDistribution(source);
      const app = await startDevice(
        makeKvBankPaymentOfferStorage(memoryKvPorts().ports.kv),
        firstPayer,
      );
      await app.open([wrap]);
      const [row] = app.registry.get(bankPaymentOfferMessagesAtom);
      if (!row) throw new Error("missing offer");
      expect(app.statuses()).toEqual(["offered"]);
      const preview = formatChatMessagePreviewText({
        content: row.content,
        direction: row.direction,
        formatDisplayedAmountText: String,
        t: (key) => en[key],
      });
      if (source === "testFlight")
        expect(preview).toBe(en.proxyPaymentUnavailable);
      else expect(preview).toContain("250 CZK");
      await act(async () => {
        const accepted = await app.registry
          .get(bankOfferCommandsAtom)
          ?.read()
          .respondToBankPaymentOffer(row, "accepted");
        expect(accepted).toBe(source === "android");
      });
      expect(app.sentTo(offerer.pubkey)).toHaveLength(
        source === "android" ? 1 : 0,
      );
      await app.stop();
    }
  });

  const withQueuedInvitation = () => {
    const storage = makeKvBankPaymentOfferStorage(memoryKvPorts().ports.kv);
    const offeredAt = NOW - 60;
    const queue = bankPaymentOfferStaggerQueue({
      amountSat: 4200,
      amountText: "250 CZK",
      currency: null,
      delaySec: 10,
      firstSentAtSec: offeredAt,
      offerId,
      ownerPubkey: offerer.pubkey,
      peers: [secondPayer.pubkey],
    });
    if (!queue) throw new Error("missing queue");
    storage.rememberBankPaymentOfferStaggerQueue(queue);
    return { storage, offeredAt, queue };
  };

  it("leaves a queued invitation for a supported installation", async () => {
    const { storage, offeredAt, queue } = withQueuedInvitation();
    const { offered } = await offerAndAcceptance(offeredAt, NOW - 30);
    installDistribution("testFlight");
    const app = await startDevice(storage);
    await app.open([offered]);
    expect(app.statuses()).toEqual(["offered"]);
    expect(app.sentTo(secondPayer.pubkey)).toEqual([]);
    expect(storage.readBankPaymentOfferStaggerRecords(offerer.pubkey)).toEqual([
      queue,
    ]);
    await app.stop();
  });

  it("sends nothing to the next payer on a cold start when the first payer accepted while the stagger came due", async () => {
    const { storage, offeredAt } = withQueuedInvitation();
    const { offered, accepted } = await offerAndAcceptance(offeredAt, NOW - 30);

    const app = await startDevice(storage);
    await app.open([offered, accepted]);

    expect(app.statuses()).toEqual(["accepted"]);
    expect(app.sentTo(secondPayer.pubkey)).toEqual([]);
    expect(storage.readBankPaymentOfferStaggerRecords(offerer.pubkey)).toEqual(
      [],
    );
    await app.stop();
  });

  it("cancels an acceptance whose deadline passed before the inbox caught up, without sending the bank details", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    const storage = makeKvBankPaymentOfferStorage(memoryKvPorts().ports.kv);
    await storage.rememberBankPaymentOfferSpdPayload({
      offerId,
      ownerPubkey: offerer.pubkey,
      singleTabRiskAccepted: true,
      spdPayload: "SPD*1.0*ACC:CZ5855000000001265098001*AM:250.00*CC:CZK",
    });
    const { offered, accepted } = await offerAndAcceptance(
      NOW - 290,
      NOW - 250,
    );

    const app = await startDevice(storage);
    await app.open([offered, accepted], () =>
      vi.setSystemTime((NOW + 60) * 1000),
    );

    expect(app.statuses()).toEqual(["canceled"]);
    expect(app.sentTo(firstPayer.pubkey)).toHaveLength(1);
    await app.stop();
  });
});

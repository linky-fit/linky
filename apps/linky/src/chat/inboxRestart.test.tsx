import {
  BankOfferDraft,
  BankOfferId,
  BankOffers,
  Chat,
  Emoji,
  encodeNpub,
  encodeNsec,
  MessageText,
  ReactionDraft,
  Reactions,
  RumorId,
  runLinkstr,
  SeenReceiptDraft,
  SeenReceipts,
  TextMessageDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type {
  LinkstrIdentityService,
  LinkstrServices,
} from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import { NostrTransport, RelayPublishResult } from "@linky-fit/linkstr";
import { linkstrConfigAtom } from "@linky-fit/linkstr-react";
import {
  fakeTransport,
  fakeTransportLayer,
  makeIdentity,
  relayA,
} from "@linky-fit/linkstr-react/testing";
import type {
  FakeSubscription,
  PublishedEvent,
} from "@linky-fit/linkstr-react/testing";
import { HANDLED_WRAPS_FLUSH_DELAY_MS } from "@linky-fit/linky-core/lib/handledWrapStore";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import { kvSentSeenReceipts } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { useObservedSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useObservedSeenReceiptSync";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import { usePeerSeenWindows } from "@linky-fit/linky-core/react/messages/usePeerSeenWindows";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
  NewLocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import { makeConversationsRepository } from "@linky-fit/linksync";
import {
  applyBankPaymentOfferSnapshot,
  emptyBankPaymentOfferState,
  type BankPaymentOfferState,
} from "@linky-fit/proxy-payment";
import { Effect, Layer } from "effect";
import { act, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { describe, expect, it, vi } from "vitest";

const unwraps = vi.hoisted(() => ({ count: 0 }));

/** Counts unwraps: each one is the two NIP-44 decryptions of a wrap and its seal. */
vi.mock(
  "../../../../packages/linkstr/src/internal/giftWrap",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../packages/linkstr/src/internal/giftWrap")
      >();
    return {
      ...actual,
      unwrapToRumor: (...args: Parameters<typeof actual.unwrapToRumor>) => {
        unwraps.count++;
        return actual.unwrapToRumor(...args);
      },
    };
  },
);

const me = makeIdentity();
const peer = makeIdentity();
const PEER_CONTACT_ID = "contact-peer";
const nowSec = () => Math.floor(Date.now() / 1000);

/** Publishes as `author` through linkstr and returns the copy addressed to `recipient`. */
const wrapOf = async <A, E>(
  author: LinkstrIdentityService,
  recipient: LinkstrIdentityService,
  send: Effect.Effect<A, E, LinkstrServices>,
): Promise<PublishedEvent> => {
  const published: Array<PublishedEvent> = [];
  await runLinkstr(
    {
      secretKey: author.secretKey,
      readRelays: [relayA],
      writeRelays: [relayA],
      transport: fakeTransportLayer(published, []),
    },
    send,
  );
  const wrap = published.find(
    (event) => recipientOf(event) === recipient.pubkey,
  );
  if (wrap === undefined) throw new Error("no copy for the recipient");
  return wrap;
};

interface Device {
  readonly kv: KeyValuePort;
  readonly ports: ReturnType<typeof memoryKvPorts>["ports"];
  /** Messages the device has stored, as the Evolu sync would hold them. */
  readonly messages: Array<LocalNostrMessage>;
  readonly storedMessages: Array<NewLocalNostrMessage>;
  readonly storedReactions: Array<NewLocalNostrReaction>;
  readonly published: Array<PublishedEvent>;
  /** Each state of the proxy payment offers since this start, rebuilt in memory as the app keeps them. */
  readonly offerStates: Array<BankPaymentOfferState>;
}

const newDevice = (): Device => {
  const { ports } = memoryKvPorts();
  return {
    kv: ports.kv,
    ports,
    messages: [],
    storedMessages: [],
    storedReactions: [],
    published: [],
    offerStates: [],
  };
};

interface ProbeProps {
  readonly device: Device;
  readonly enabled: boolean;
  /** The peer's chat is open, so seen receipts are reported. */
  readonly chatOpen: boolean;
}

/** The messaging engine's inbox consumer and seen-receipt sender, over the device's stores. */
const Probe = ({ device, enabled, chatOpen }: ProbeProps) => {
  const conversations = useMemo(
    () => makeConversationsRepository(makeTestLinkyStore().store),
    [],
  );
  const sentReceipts = useMemo(
    () => kvSentSeenReceipts(device.kv, me.pubkey),
    [device.kv],
  );
  const peerSeen = usePeerSeenWindows({
    contacts: [],
    conversations,
    sentReceipts,
  });
  useLinkstrInboxSync({
    kv: device.kv,
    advanceContactPeerSeen: () => NO_WRITE,
    appendLocalNostrMessage: (message) => {
      device.storedMessages.push(message);
      return {
        id: `message-${device.storedMessages.length}`,
        written: NO_WRITE,
      };
    },
    appendLocalNostrReaction: (reaction) => {
      device.storedReactions.push(reaction);
      return {
        id: `reaction-${device.storedReactions.length}`,
        written: NO_WRITE,
      };
    },
    applyAppMessage: () => NO_WRITE,
    applyBankPaymentOfferSnapshot: (event) => {
      const applied = applyBankPaymentOfferSnapshot(
        device.offerStates.at(-1) ?? emptyBankPaymentOfferState,
        event,
        me.pubkey,
        nowSec(),
      );
      device.offerStates.push(applied.state);
      return applied.accepted;
    },
    contacts: [],
    currentNsec: encodeNsec(me.secretKey),
    enabled,
    formatDisplayedAmountText: String,
    getPeerSeenWindow: () => null,
    logPayStep: () => {},
    maybeShowPwaNotification: () => Promise.resolve(),
    messagesVisibleSinceSec: null,
    latestMessages: () => device.messages,
    nostrMessagesLocal: device.messages,
    knownReactionKeysRef: { current: new Set() },
    nostrReactionsLocal: [],
    onOpenInboxMessageToast: () => {},
    pushToast: () => {},
    recordSentSeenReceipt: peerSeen.recordSentSeenReceipt,
    markLocalNostrMessageDeleted: () => NO_WRITE,
    route: { kind: "none" },
    softDeleteLocalNostrReactionsByWrapIds: () => NO_WRITE,
    storeRetractedReaction: () => NO_WRITE,
    t: (key) => key,
    updateLocalNostrMessage: () => NO_WRITE,
    updateLocalNostrReaction: () => NO_WRITE,
    writtenOf: () => NO_WRITE,
  });
  const observedIds = useMemo(
    () => new Set(device.messages.map(({ id }) => id)),
    [device.messages],
  );
  useObservedSeenReceiptSync({
    chatMessages: device.messages,
    documentVisible: true,
    seenReceiptsEnabledAtSec: 1,
    route: chatOpen ? { kind: "chat", id: PEER_CONTACT_ID } : { kind: "none" },
    selectedContact: { id: PEER_CONTACT_ID, npub: encodeNpub(peer.pubkey) },
    observedIds,
    sentReceipts,
  });
  return null;
};

const peerCopiesRejected = (
  published: Array<PublishedEvent>,
  subscriptions: Array<FakeSubscription>,
): Layer.Layer<NostrTransport> => {
  const transport = fakeTransport(published, subscriptions);
  return Layer.succeed(NostrTransport, {
    ...transport,
    publish: (relays, event) =>
      recipientOf(event) === peer.pubkey
        ? Effect.sync(() => {
            published.push(event);
            return relays.map(
              (relay) =>
                new RelayPublishResult({
                  relay,
                  accepted: false,
                  detail: "blocked",
                }),
            );
          })
        : transport.publish(relays, event),
  });
};

/**
 * One app start on `device`: a fresh runtime over its key-value storage. The
 * relay replays `backfill` before its EOSE on every subscription, as a relay
 * serves the stored wraps of the backfill window.
 */
const startApp = async (
  device: Device,
  backfill: ReadonlyArray<PublishedEvent>,
  {
    chatOpen = false,
    rejectPeerCopies = false,
  }: {
    readonly chatOpen?: boolean;
    /** Every relay rejects the copies addressed to the peer. */
    readonly rejectPeerCopies?: boolean;
  } = {},
) => {
  unwraps.count = 0;
  const subscriptions: Array<FakeSubscription> = [];
  device.offerStates.splice(0);
  const registry = makeTestAppRegistry({
    ports: device.ports,
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });
  const config = buildLinkstrConfig({
    nsec: encodeNsec(me.secretKey),
    fetchRelays: [],
    inboxCursors: null,
    storage: device.kv,
    nostrRelays: device.ports.config.nostrRelays,
    inspector: false,
    handledWraps: device.kv,
  });
  if (config === null) throw new Error("no config");
  registry.set(linkstrConfigAtom, {
    ...config,
    readRelays: [relayA],
    writeRelays: [relayA],
    transport: rejectPeerCopies
      ? peerCopiesRejected(device.published, subscriptions)
      : fakeTransportLayer(device.published, subscriptions),
  });
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const show = (props: Omit<ProbeProps, "device">) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Probe device={device} {...props} />
        </RegistryContext.Provider>,
      ),
    );
  /** Waits for the subscription the inbox opens, then serves the backfill. */
  const replay = async () => {
    await expect.poll(() => subscriptions.length).toBe(1);
    for (const wrap of backfill) subscriptions[0]?.onEvent(wrap);
    subscriptions[0]?.eose();
  };
  await show({ enabled: true, chatOpen });
  await replay();
  return {
    /** The unwraps since this start, or since the last call. */
    takeUnwraps: () => {
      const count = unwraps.count;
      unwraps.count = 0;
      return count;
    },
    show,
    replay,
    /** Delivers `wrap` live, after the backfill. */
    deliver: (wrap: PublishedEvent) =>
      act(async () => subscriptions[0]?.onEvent(wrap)),
    /** Stops the inbox as on a move to the background, and starts it again. */
    backgroundAndReturn: async () => {
      await show({ enabled: false, chatOpen: false });
      await expect.poll(() => subscriptions.length).toBe(0);
      await show({ enabled: true, chatOpen: false });
      await replay();
    },
    stop: async () => {
      await act(async () => root.unmount());
      registry.dispose();
    },
  };
};

/** Waits past the store's write delay, so whatever it recorded is on the device. */
const afterStoreWrites = () =>
  new Promise((resolve) =>
    setTimeout(resolve, HANDLED_WRAPS_FLUSH_DELAY_MS + 200),
  );

describe("the inbox across starts of the app", () => {
  it("does not unwrap again, after a return from the background, a message this session handled", async () => {
    const device = newDevice();
    const message = await wrapOf(
      peer,
      me,
      Effect.flatMap(Chat, (chat) =>
        chat.sendText(
          new TextMessageDraft({
            to: me.pubkey,
            content: MessageText.make("hello"),
          }),
        ),
      ),
    );

    const app = await startApp(device, [message]);
    await expect.poll(() => device.storedMessages.length).toBe(1);
    expect(app.takeUnwraps()).toBe(1);

    await app.backgroundAndReturn();
    await afterStoreWrites();

    expect(app.takeUnwraps()).toBe(0);
    expect(device.storedMessages).toHaveLength(1);
    await app.stop();
  });

  it("delivers a reaction waiting for its message again after a restart, and applies it once the message is stored", async () => {
    const device = newDevice();
    const target = RumorId.make("ab".repeat(32));
    const reaction = await wrapOf(
      peer,
      me,
      Effect.flatMap(Reactions, (reactions) =>
        reactions.react(
          new ReactionDraft({
            to: me.pubkey,
            target,
            targetKind: "text",
            targetAuthor: peer.pubkey,
            emoji: Emoji.make("👍"),
          }),
        ),
      ),
    );

    const first = await startApp(device, [reaction]);
    await afterStoreWrites();
    expect(device.storedReactions).toEqual([]);
    await first.stop();

    device.messages.push({
      id: "message-from-sync",
      contactId: PEER_CONTACT_ID,
      content: "hi",
      createdAtSec: nowSec() - 60,
      direction: "in",
      pubkey: peer.pubkey,
      rumorId: target,
      status: "sent",
      wrapId: target,
    });
    const second = await startApp(device, [reaction]);

    await expect
      .poll(() => device.storedReactions.map(({ messageId }) => messageId))
      .toEqual([target]);
    await second.stop();
  });

  it("delivers a proxy payment offer again after a restart, so the offer is known again", async () => {
    const device = newDevice();
    const offer = await wrapOf(
      peer,
      me,
      Effect.flatMap(BankOffers, (offers) =>
        offers.send(
          new BankOfferDraft({
            to: me.pubkey,
            offerId: BankOfferId.make("offer-1"),
            offerer: peer.pubkey,
            status: "offered",
            amountText: "250 CZK",
            text: "Can you pay this for me?",
            amountSat: 4200,
          }),
        ),
      ),
    );

    const first = await startApp(device, [offer]);
    await expect.poll(() => device.offerStates.at(-1)?.offers.length).toBe(1);
    await afterStoreWrites();
    await first.stop();

    const second = await startApp(device, [offer]);
    await expect.poll(() => device.offerStates.at(-1)?.offers.length).toBe(1);
    expect(second.takeUnwraps()).toBe(1);
    await second.stop();
  });

  it("sends no second seen receipt on a cold start into the conversation it reported", async () => {
    const device = newDevice();
    device.messages.push({
      id: "seen-message",
      contactId: PEER_CONTACT_ID,
      content: "seen before",
      createdAtSec: nowSec() - 60,
      direction: "in",
      pubkey: peer.pubkey,
      rumorId: RumorId.make("cd".repeat(32)),
      status: "sent",
      wrapId: "cd".repeat(32),
    });
    const receiptsToPeer = () =>
      device.published.filter((event) => recipientOf(event) === peer.pubkey);

    const first = await startApp(device, [], { chatOpen: true });
    await expect.poll(() => receiptsToPeer().length).toBe(1);
    await first.stop();

    const echoes = device.published.filter(
      (event) => recipientOf(event) === me.pubkey,
    );
    const second = await startApp(device, echoes, { chatOpen: true });
    await afterStoreWrites();

    expect(receiptsToPeer()).toHaveLength(1);
    await second.stop();
  });

  it("does not unwrap again, after a restart, the echo of a seen receipt it kept", async () => {
    const device = newDevice();
    const echo = await wrapOf(
      me,
      me,
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.send(
          new SeenReceiptDraft({
            to: peer.pubkey,
            sinceSec: UnixSeconds.make(1),
            seenUpToSec: UnixSeconds.make(nowSec() - 60),
          }),
        ),
      ),
    );

    const first = await startApp(device, [echo]);
    await afterStoreWrites();
    expect(first.takeUnwraps()).toBe(1);
    await first.stop();

    const second = await startApp(device, [echo]);
    await afterStoreWrites();

    expect(second.takeUnwraps()).toBe(0);
    await second.stop();
  });

  it("publishes no copy to itself of a seen receipt whose copy to the peer was rejected, keeps no window, and sends it again after a restart", async () => {
    const device = newDevice();
    const seenAtSec = nowSec() - 60;
    device.messages.push({
      id: "unseen-message",
      contactId: PEER_CONTACT_ID,
      content: "not reported yet",
      createdAtSec: seenAtSec,
      direction: "in",
      pubkey: peer.pubkey,
      rumorId: RumorId.make("ef".repeat(32)),
      status: "sent",
      wrapId: "ef".repeat(32),
    });
    const receiptsTo = (pubkey: string) =>
      device.published.filter((event) => recipientOf(event) === pubkey);
    const keptWindows = () =>
      kvSentSeenReceipts(device.kv, me.pubkey).windowsOf(peer.pubkey);

    const first = await startApp(device, [], {
      chatOpen: true,
      rejectPeerCopies: true,
    });
    await expect.poll(() => receiptsTo(peer.pubkey).length).toBe(1);
    await afterStoreWrites();
    expect(receiptsTo(me.pubkey)).toEqual([]);
    expect(keptWindows()).toEqual([]);
    await first.stop();

    const second = await startApp(device, [], { chatOpen: true });

    await expect.poll(() => receiptsTo(peer.pubkey).length).toBe(2);
    await expect.poll(() => receiptsTo(me.pubkey).length).toBe(1);
    await expect
      .poll(keptWindows)
      .toEqual([{ sinceSec: 1, seenUpToSec: seenAtSec }]);
    await second.stop();
  });

  it("keeps the window an echo of another device's seen receipt reports", async () => {
    const device = newDevice();
    const seenUpToSec = nowSec() - 60;
    const echo = await wrapOf(
      me,
      me,
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.send(
          new SeenReceiptDraft({
            to: peer.pubkey,
            sinceSec: UnixSeconds.make(1),
            seenUpToSec: UnixSeconds.make(seenUpToSec),
          }),
        ),
      ),
    );

    const app = await startApp(device, [echo]);

    await expect
      .poll(() =>
        kvSentSeenReceipts(device.kv, me.pubkey).windowsOf(peer.pubkey),
      )
      .toEqual([{ sinceSec: 1, seenUpToSec }]);
    await app.stop();
  });
});

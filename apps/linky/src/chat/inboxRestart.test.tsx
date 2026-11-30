import {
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
import { linkstrConfigAtom } from "@linky-fit/linkstr-react";
import {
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
import { NO_WRITE } from "@linky-fit/linky-core/lib/storeWrite";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { useChatSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useChatSeenReceiptSync";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
  NewLocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import { Effect } from "effect";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { describe, expect, it } from "vitest";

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
  };
};

interface ProbeProps {
  readonly device: Device;
  readonly enabled: boolean;
  /** The peer's chat is open, so seen receipts are reported. */
  readonly chatOpen: boolean;
  readonly sentReceipts: Map<string, number>;
}

/** The messaging engine's inbox consumer and seen-receipt sender, over the device's stores. */
const Probe = ({ device, enabled, chatOpen, sentReceipts }: ProbeProps) => {
  const sentUpToSecByPubkeyRef = useRef(sentReceipts);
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
    applyBankPaymentOfferSnapshot: () => [],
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
    recordSentSeenReceipt: (peerPubkey, seenUpToSec) => {
      if (seenUpToSec > (sentReceipts.get(peerPubkey) ?? 0))
        sentReceipts.set(peerPubkey, seenUpToSec);
    },
    markLocalNostrMessageDeleted: () => NO_WRITE,
    route: { kind: "none" },
    softDeleteLocalNostrReactionsByWrapIds: () => NO_WRITE,
    storeRetractedReaction: () => NO_WRITE,
    t: (key) => key,
    updateLocalNostrMessage: () => NO_WRITE,
    updateLocalNostrReaction: () => NO_WRITE,
    writtenOf: () => NO_WRITE,
  });
  useChatSeenReceiptSync({
    chatMessages: device.messages,
    documentVisible: true,
    seenReceiptsEnabledAtSec: 1,
    route: chatOpen ? { kind: "chat", id: PEER_CONTACT_ID } : { kind: "none" },
    selectedContact: { id: PEER_CONTACT_ID, npub: encodeNpub(peer.pubkey) },
    sentUpToSecByPubkeyRef,
  });
  return null;
};

/**
 * One app start on `device`: a fresh runtime over its key-value storage. The
 * relay replays `backfill` before its EOSE on every subscription, as a relay
 * serves the stored wraps of the backfill window.
 */
const startApp = async (
  device: Device,
  backfill: ReadonlyArray<PublishedEvent>,
) => {
  const subscriptions: Array<FakeSubscription> = [];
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
    transport: fakeTransportLayer(device.published, subscriptions),
  });
  const sentReceipts = new Map<string, number>();
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const show = (props: Omit<ProbeProps, "device" | "sentReceipts">) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Probe device={device} sentReceipts={sentReceipts} {...props} />
        </RegistryContext.Provider>,
      ),
    );
  /** Waits for the subscription the inbox opens, then serves the backfill. */
  const replay = async () => {
    await expect.poll(() => subscriptions.length).toBe(1);
    for (const wrap of backfill) subscriptions[0]?.onEvent(wrap);
    subscriptions[0]?.eose();
  };
  await show({ enabled: true, chatOpen: false });
  await replay();
  return {
    sentReceipts,
    show,
    replay,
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

    await app.backgroundAndReturn();
    await new Promise((resolve) => setTimeout(resolve, 100));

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

  it("does not send a seen receipt again after a restart: the echo of the one sent before is delivered again", async () => {
    const device = newDevice();
    const seenUpToSec = UnixSeconds.make(nowSec() - 60);
    const echo = await wrapOf(
      me,
      me,
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.send(
          new SeenReceiptDraft({
            to: peer.pubkey,
            sinceSec: UnixSeconds.make(1),
            seenUpToSec,
          }),
        ),
      ),
    );
    device.messages.push({
      id: "seen-message",
      contactId: PEER_CONTACT_ID,
      content: "seen before",
      createdAtSec: seenUpToSec,
      direction: "in",
      pubkey: peer.pubkey,
      rumorId: RumorId.make("cd".repeat(32)),
      status: "sent",
      wrapId: "cd".repeat(32),
    });

    const first = await startApp(device, [echo]);
    await expect
      .poll(() => first.sentReceipts.get(peer.pubkey))
      .toBe(seenUpToSec);
    await afterStoreWrites();
    await first.stop();

    const second = await startApp(device, [echo]);
    await expect
      .poll(() => second.sentReceipts.get(peer.pubkey))
      .toBe(seenUpToSec);
    await second.show({ enabled: true, chatOpen: true });
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(device.published).toEqual([]);
    await second.stop();
  });
});

import { MintRecommendations } from "./mintRecommendations";
import { Layer } from "effect";
import { AppData } from "./appData/AppData";
import { AppMessages } from "./appMessages/AppMessages";
import { BankOffers } from "./bankOffers/BankOffers";
import { Chat } from "./chat/Chat";
import type { SigningCredentials } from "./services/LinkstrIdentity";
import { HandledWrapStore } from "./inbox/HandledWrapStore";
import { InboxCursorStore } from "./inbox/InboxCursorStore";
import { WrapInbox } from "./inbox/WrapInbox";
import { Listings } from "./listings/Listings";
import { MuteList } from "./muteList/MuteList";
import { NostrConnect } from "./nostrConnect/NostrConnect";
import { NostrConnectClient } from "./nostrConnect/NostrConnectClient";
import { Outbox } from "./outbox/Outbox";
import { OutboxStore } from "./outbox/OutboxStore";
import { PaymentNotices } from "./paymentNotices/PaymentNotices";
import { PrivateContacts } from "./privateContacts/PrivateContacts";
import { Profiles } from "./profiles/Profiles";
import { ProfileWatch } from "./profiles/ProfileWatch";
import { Reactions } from "./reactions/Reactions";
import { RelayLists } from "./relayLists/RelayLists";
import { RemoteSigner } from "./remoteSigner/RemoteSigner";
import { SeenReceipts } from "./seenReceipts/SeenReceipts";
import { LinkstrIdentity } from "./services/LinkstrIdentity";
import type { NostrTransport } from "./services/NostrTransport";
import { RelayPolicy, type RelayPolicyService } from "./services/RelayPolicy";
import type { WatchCoverageStore } from "./watch/WatchCoverageStore";

export type LinkstrServicesConfig = RelayPolicyService &
  SigningCredentials & {
    /**
     * Taken as-is: the composition root decorates it first (inspector/health
     * taps, test fakes) when it wants observability.
     */
    readonly transport: Layer.Layer<NostrTransport>;
    /** Durable outbox job storage; defaults to non-durable in-memory storage. */
    readonly outboxStore?: Layer.Layer<OutboxStore> | undefined;
    /** Durable inbox cursor storage; defaults to non-durable in-memory storage. */
    readonly inboxCursorStore?: Layer.Layer<InboxCursorStore> | undefined;
    /** Wraps handled for good, skipped before decrypting; without it every backfill unwraps again. */
    readonly handledWrapStore?: Layer.Layer<HandledWrapStore> | undefined;
    /** What each relay already replayed to the profile and listings watches; without it that is kept in memory. */
    readonly watchCoverageStore?: Layer.Layer<WatchCoverageStore> | undefined;
  };

/**
 * The one place that knows how to assemble the vertical services over the
 * base services (identity, relay policy, transport). Composition roots layer
 * their own environment on top: the react runtime merges inspector and relay
 * health, the headless runner provides the result per call.
 */
export const linkstrServices = (config: LinkstrServicesConfig) =>
  Layer.mergeAll(
    AppData.layer,
    AppMessages.layer,
    BankOffers.layer,
    Chat.layer,
    Outbox.layer.pipe(
      Layer.provide([
        Chat.layer,
        Reactions.layer,
        AppMessages.layer,
        config.outboxStore ?? OutboxStore.inMemory,
      ]),
    ),
    PaymentNotices.layer,
    Reactions.layer,
    SeenReceipts.layer,
    WrapInbox.layer.pipe(
      Layer.provide(config.inboxCursorStore ?? InboxCursorStore.inMemory),
      Layer.provide(config.handledWrapStore ?? Layer.empty),
    ),
    PrivateContacts.layer,
    Profiles.layer,
    Layer.mergeAll(ProfileWatch.layer, Listings.layer).pipe(
      Layer.provide(config.watchCoverageStore ?? Layer.empty),
    ),
    RelayLists.layer,
    MuteList.layer,
    MintRecommendations.layer,
    NostrConnect.layer,
    NostrConnectClient.layer,
    RemoteSigner.layer,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        config.signer
          ? Layer.succeed(LinkstrIdentity, config.signer)
          : LinkstrIdentity.fromSecretKey(config.secretKey),
        RelayPolicy.fixed({
          dmRelays: config.dmRelays,
          appMessageFallback: config.appMessageFallback,
          readRelays: config.readRelays,
          writeRelays: config.writeRelays,
        }),
        config.transport,
      ),
    ),
  );

/** Everything `linkstrServices` provides. */
export type LinkstrServices = Layer.Success<ReturnType<typeof linkstrServices>>;

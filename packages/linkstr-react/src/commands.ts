import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import {
  AppData,
  AppMessages,
  BankOffers,
  Chat,
  Listings,
  MintRecommendations,
  MuteList,
  NostrConnect,
  Outbox,
  PaymentNotices,
  PrivateContacts,
  Profiles,
  RelayLists,
  RemoteSigner,
  SeenReceipts,
  WrapInbox,
} from "@linky-fit/linkstr";
import type {
  AppDataDraft,
  AppDataQuery,
  AppMessageDraft,
  BankOfferDraft,
  DiscoverActiveProfilesOptions,
  FetchProfileOptions,
  GroupSendDraft,
  ListingsDraft,
  NostrConnectRequest,
  OutboxRef,
  PaymentNoticeDraft,
  ProfileMetadata,
  Pubkey,
  RelayListsDraft,
  RelayUrl,
  OutboxOperation,
  SearchProfilesOptions,
  SeenReceiptDraft,
  PublishMuteListOptions,
  StatusDraft,
  UnixSeconds,
  WrapId,
} from "@linky-fit/linkstr";
import { Effect, Exit } from "effect";
import type { Fiber } from "effect";
import { useContext, useMemo } from "react";
import type { LinkstrNotConfigured } from "./errors";
import { linkstrRuntimeAtom } from "./runtime";

type LinkstrServices =
  typeof linkstrRuntimeAtom extends Atom.AtomRuntime<infer R, unknown>
    ? R
    : never;

/** Runs an effect once over the linkstr services; failures resolve as `Exit` values. */
export type LinkstrRun = <A, E>(
  effect: Effect.Effect<A, E, LinkstrServices>,
) => Promise<Exit.Exit<A, E | LinkstrNotConfigured>>;

export interface EnqueueOutboxInput {
  readonly op: OutboxOperation;
  readonly ref: OutboxRef;
}

export interface FetchWrapEventParams {
  readonly wrapId: WrapId;
  readonly extraRelays?: ReadonlyArray<RelayUrl>;
}

const makeLinkstrCommands = (run: LinkstrRun) => ({
  run,
  enqueueOutbox: ({ op, ref }: EnqueueOutboxInput) =>
    run(Effect.flatMap(Outbox, (outbox) => outbox.enqueue(op, ref))),
  sendGroupMessage: (draft: GroupSendDraft) =>
    run(Effect.flatMap(Chat, (chat) => chat.sendGroupMessage(draft))),
  resolvePaymentRequestRelays: (peer: Pubkey, nprofile: string) =>
    run(
      Effect.flatMap(Chat, (chat) =>
        chat.resolvePaymentRequestRelays(peer, nprofile),
      ),
    ),
  sendPaymentNotice: (draft: PaymentNoticeDraft) =>
    run(Effect.flatMap(PaymentNotices, (notices) => notices.send(draft))),
  sendSeenReceipt: (draft: SeenReceiptDraft) =>
    run(Effect.flatMap(SeenReceipts, (receipts) => receipts.send(draft))),
  sendLatestSeenReceipt: (draftNow: () => SeenReceiptDraft | null) =>
    run(
      Effect.flatMap(SeenReceipts, (receipts) => receipts.sendLatest(draftNow)),
    ),
  sendBankOffer: (draft: BankOfferDraft) =>
    run(Effect.flatMap(BankOffers, (bankOffers) => bankOffers.send(draft))),
  sendAppMessage: (draft: AppMessageDraft, onAccepted?: (id: WrapId) => void) =>
    run(
      Effect.flatMap(AppMessages, (messages) =>
        messages.send(draft, onAccepted),
      ),
    ),
  publishProfile: (
    metadata: ProfileMetadata,
    onAccepted?: (sentAt: UnixSeconds) => void,
  ) =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.publishProfile(metadata, onAccepted),
      ),
    ),
  publishStatus: (
    draft: StatusDraft,
    onAccepted?: (sentAt: UnixSeconds) => void,
  ) =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.publishStatus(draft, onAccepted),
      ),
    ),
  withdrawProfileAndListings: () =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.withdrawProfileAndListings(),
      ),
    ),
  republishOwnProfile: () =>
    run(Effect.flatMap(Profiles, (profiles) => profiles.republishOwnProfile())),
  fetchProfile: (pubkey: Pubkey, options?: FetchProfileOptions) =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.fetchProfile(pubkey, options),
      ),
    ),
  fetchProfiles: (pubkeys: ReadonlyArray<Pubkey>) =>
    run(
      Effect.flatMap(Profiles, (profiles) => profiles.fetchProfiles(pubkeys)),
    ),
  discoverActiveProfiles: (options?: DiscoverActiveProfilesOptions) =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.discoverActiveProfiles(options),
      ),
    ),
  searchProfiles: ({
    query,
    options,
  }: {
    readonly query: string;
    readonly options?: SearchProfilesOptions;
  }) =>
    run(
      Effect.flatMap(Profiles, (profiles) =>
        profiles.searchProfiles(query, options),
      ),
    ),
  publishRelayLists: (draft: RelayListsDraft) =>
    run(
      Effect.flatMap(RelayLists, (relayLists) =>
        relayLists.publishRelayLists(draft),
      ),
    ),
  fetchPeerPreferences: (peer: Pubkey, hints?: readonly RelayUrl[]) =>
    run(
      Effect.flatMap(RelayLists, (lists) =>
        lists.fetchPeerPreferences(peer, hints),
      ),
    ),
  resolveDmInbox: (relays: readonly RelayUrl[]) =>
    run(Effect.flatMap(RelayLists, (lists) => lists.resolveDmInbox(relays))),
  fetchOwnRelayLists: () =>
    run(
      Effect.flatMap(RelayLists, (relayLists) =>
        relayLists.fetchOwnRelayLists(),
      ),
    ),
  fetchNostrContacts: () =>
    run(Effect.flatMap(PrivateContacts, (contacts) => contacts.fetch())),
  publishPrivateContacts: (
    pubkeys: ReadonlyArray<Pubkey>,
    shouldRemove: (pubkey: Pubkey) => boolean,
  ) =>
    run(
      Effect.flatMap(PrivateContacts, (contacts) =>
        contacts.publish(pubkeys, shouldRemove),
      ),
    ),
  publishMuteList: (
    pubkeys: ReadonlyArray<Pubkey>,
    options?: PublishMuteListOptions,
  ) =>
    run(
      Effect.flatMap(MuteList, (muteList) =>
        muteList.publishMuteList(pubkeys, options),
      ),
    ),
  fetchMintRecommendations: () =>
    run(Effect.flatMap(MintRecommendations, (service) => service.fetch())),
  fetchOwnMuteList: () =>
    run(Effect.flatMap(MuteList, (muteList) => muteList.fetchOwnMuteList())),
  fetchWrapEvent: ({ wrapId, extraRelays }: FetchWrapEventParams) =>
    run(
      Effect.flatMap(WrapInbox, (inbox) =>
        inbox.fetchWrapEvent(
          wrapId,
          extraRelays === undefined ? undefined : { extraRelays },
        ),
      ),
    ),
  nostrConnectLogin: (request: NostrConnectRequest) =>
    run(Effect.flatMap(NostrConnect, (connect) => connect.login(request))),
  createSignerPairing: (relays: ReadonlyArray<RelayUrl>) =>
    run(Effect.flatMap(RemoteSigner, (signer) => signer.createPairing(relays))),
  publishListings: (draft: ListingsDraft) =>
    run(Effect.flatMap(Listings, (listings) => listings.publish(draft))),
  publishAppData: (draft: AppDataDraft) =>
    run(Effect.flatMap(AppData, (appData) => appData.publish(draft))),
  fetchAppData: (query: AppDataQuery) =>
    run(Effect.flatMap(AppData, (appData) => appData.fetch(query))),
});

export type LinkstrCommands = ReturnType<typeof makeLinkstrCommands>;

type RunOnRuntime = <A, E>(
  effect: Effect.Effect<A, E, LinkstrServices>,
) => Promise<Exit.Exit<A, E>>;

/**
 * Runs effects on one runtime build; rebuilding the runtime interrupts the
 * runs still in flight on the old one. Kept alive so the runtime outlives
 * the component that started a run.
 */
const linkstrRunAtom = Atom.keepAlive(
  Atom.readable((get) =>
    AsyncResult.map(get(linkstrRuntimeAtom), (context) => {
      const running = new Set<Fiber.Fiber<unknown, unknown>>();
      let closed = false;
      get.addFinalizer(() => {
        closed = true;
        for (const fiber of running) fiber.interruptUnsafe();
      });
      const run: RunOnRuntime = (effect) =>
        new Promise((resolve) => {
          if (closed) return resolve(Exit.interrupt());
          const fiber = Effect.runForkWith(context)(effect);
          running.add(fiber);
          fiber.addObserver((exit) => {
            running.delete(fiber);
            resolve(exit);
          });
        });
      return run;
    }),
  ),
);

/**
 * The linkstr operations over `registry`. Each call runs exactly once, on the
 * runtime current when the call is made (waiting while it builds), and
 * resolves with its own `Exit`.
 */
export const linkstrCommands = (
  registry: AtomRegistry.AtomRegistry,
): LinkstrCommands =>
  makeLinkstrCommands(<A, E>(effect: Effect.Effect<A, E, LinkstrServices>) => {
    const runOn = (
      run: Exit.Exit<RunOnRuntime, LinkstrNotConfigured>,
    ): Promise<Exit.Exit<A, E | LinkstrNotConfigured>> =>
      Exit.isSuccess(run)
        ? run.value(effect)
        : Promise.resolve(Exit.failCause(run.cause));
    const current = registry.get(linkstrRunAtom);
    if (current.waiting || AsyncResult.isInitial(current)) {
      return Effect.runPromiseExit(
        AtomRegistry.getResult(registry, linkstrRunAtom, {
          suspendOnWaiting: true,
        }),
      ).then(runOn);
    }
    return runOn(
      AsyncResult.isSuccess(current)
        ? Exit.succeed(current.value)
        : Exit.failCause(current.cause),
    );
  });

/** `linkstrCommands` over the nearest registry; stable across renders. */
export const useLinkstrCommands = (): LinkstrCommands => {
  const registry = useContext(RegistryContext);
  return useMemo(() => linkstrCommands(registry), [registry]);
};

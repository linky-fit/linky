import {
  linkyScopes,
  makeConnectedAppsRepository,
  makeContactReportsRepository,
  makeContactsRepository,
  makeConversationsRepository,
  makeGroupMessagesRepository,
  makeHiddenListingsRepository,
  makeIdentityRepository,
  makeInboxCursorsRepository,
  makeOnchainTransfersRepository,
  makeListingsRepository,
  makePeerListingsRepository,
  makePinnedConversationsRepository,
  makePinnedListingsRepository,
  makeRecurringPaymentsRepository,
  makeSettingsRepository,
  makeTransactionsRepository,
  makeUnknownSendersRepository,
  makeWalletRepository,
  type LinkyStore,
} from "@linky-fit/linksync";
import { openLinkyStore } from "@linky-fit/linksync/evolu";
import { Effect, Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { diag, diagnosticsEnabled } from "../../diagnostics/diagnosticsLog";
import { diagStoreOpened } from "../../diagnostics/evoluDiagnostics";
import { platformAtom } from "../platform";
import { evoluAtom } from "./evolu";
import { reportLinkyEvoluEvent } from "./evoluInspector";

export class SessionSignedOut extends Schema.TaggedError<SessionSignedOut>()(
  "SessionSignedOut",
  {},
) {}

// The store keeps this object, so the e2e rotation switch below reaches a running store.
const appScopes = {
  ...linkyScopes,
  messages: { ...linkyScopes.messages },
};

/** Test-only: rotates the messages shard after a few writes instead of at the production limits. */
export const setMessagesRotation = (enabled: boolean): void => {
  appScopes.messages.rotation = enabled
    ? { maxBytes: 256 * 1024, maxMutations: 8, cooldownMs: 0 }
    : linkyScopes.messages.rotation;
};

/** The session's shard store; see `openLinkyStore`. */
export const linkyStoreAtom = Atom.keepAlive(
  Atom.make((get) => {
    const opened = get.once(evoluAtom);
    if (opened === null) return Effect.fail(new SessionSignedOut());
    const { kv } = get.once(platformAtom);
    const startedAt = performance.now();
    diag("store.open");
    return Effect.promise(() =>
      openLinkyStore(opened.evolu, {
        syncState: opened.run.deps.syncState,
        kv,
        scopes: appScopes,
        hasEvoluRelay: opened.hasEvoluRelay,
        memoryOnly: opened.memoryOnly,
        backgroundSubscribe: { batchSize: 4, delayMs: 250 },
        restoreFirst: ["identity", "contacts"],
        onOwnerDeleted: opened.onOwnerDeleted,
        onEvent: reportLinkyEvoluEvent,
        trace: diagnosticsEnabled(),
      }).then((store) => {
        diagStoreOpened(store, startedAt);
        return store;
      }),
    );
  }),
);

/** Answers once the account arrived whole: at once, except on a device that is restoring it. */
export const accountRestoredAtom = Atom.keepAlive(
  Atom.make((get) =>
    Effect.flatMap(get.result(linkyStoreAtom), (store) => store.restored),
  ),
);

/** The store for code outside React, such as the e2e hooks. */
export const readLinkyStore = (
  registry: AtomRegistry.AtomRegistry,
): Promise<LinkyStore> =>
  Effect.runPromise(AtomRegistry.getResult(registry, linkyStoreAtom));

/** The session's app owner id; it scopes the owner's device-local storage keys. */
export const appOwnerIdAtom = Atom.keepAlive(
  Atom.mapResult(linkyStoreAtom, (store) => store.appOwner.id),
);

const repositoryAtom = <R>(make: (store: LinkyStore) => R) =>
  Atom.keepAlive(Atom.mapResult(linkyStoreAtom, make));

export const contactsRepositoryAtom = repositoryAtom(makeContactsRepository);
export const conversationsRepositoryAtom = repositoryAtom(
  makeConversationsRepository,
);
export const groupMessagesRepositoryAtom = repositoryAtom(
  makeGroupMessagesRepository,
);
export const identityRepositoryAtom = repositoryAtom(makeIdentityRepository);
export const inboxCursorsRepositoryAtom = repositoryAtom(
  makeInboxCursorsRepository,
);
export const onchainTransfersRepositoryAtom = repositoryAtom(
  makeOnchainTransfersRepository,
);
export const recurringPaymentsRepositoryAtom = repositoryAtom(
  makeRecurringPaymentsRepository,
);
export const connectedAppsRepositoryAtom = repositoryAtom(
  makeConnectedAppsRepository,
);
export const contactReportsRepositoryAtom = repositoryAtom(
  makeContactReportsRepository,
);
export const listingsRepositoryAtom = repositoryAtom(makeListingsRepository);
export const hiddenListingsRepositoryAtom = repositoryAtom(
  makeHiddenListingsRepository,
);
export const pinnedListingsRepositoryAtom = repositoryAtom(
  makePinnedListingsRepository,
);
export const pinnedConversationsRepositoryAtom = repositoryAtom(
  makePinnedConversationsRepository,
);
export const peerListingsRepositoryAtom = repositoryAtom(
  makePeerListingsRepository,
);
export const settingsRepositoryAtom = repositoryAtom(makeSettingsRepository);
export const transactionsRepositoryAtom = repositoryAtom(
  makeTransactionsRepository,
);
export const unknownSendersRepositoryAtom = repositoryAtom(
  makeUnknownSendersRepository,
);
export const walletRepositoryAtom = repositoryAtom(makeWalletRepository);

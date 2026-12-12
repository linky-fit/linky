import * as S from "@linky-fit/linksync";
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
const appScopes = { ...S.linkyScopes, messages: { ...S.linkyScopes.messages } };
export const setMessagesRotation = (enabled: boolean): void => {
  appScopes.messages.rotation = enabled
    ? { maxBytes: 256 * 1024, maxMutations: 8, cooldownMs: 0 }
    : S.linkyScopes.messages.rotation;
};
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
        onOwnerDeleted: opened.onOwnerDeleted,
        onEvent: reportLinkyEvoluEvent,
        trace: diagnosticsEnabled(),
      }).then((store) => (diagStoreOpened(store, startedAt), store)),
    );
  }),
);
export const readLinkyStore = (
  reg: AtomRegistry.AtomRegistry,
): Promise<S.LinkyStore> =>
  Effect.runPromise(AtomRegistry.getResult(reg, linkyStoreAtom));
const repo = <R>(make: (s: S.LinkyStore) => R) =>
  Atom.keepAlive(Atom.mapResult(linkyStoreAtom, make));
export const appOwnerIdAtom = repo((s) => s.appOwner.id);
export const contactsRepositoryAtom = repo(S.makeContactsRepository);
export const conversationsRepositoryAtom = repo(S.makeConversationsRepository);
export const identityRepositoryAtom = repo(S.makeIdentityRepository);
export const inboxCursorsRepositoryAtom = repo(S.makeInboxCursorsRepository);
export const onchainTransfersRepositoryAtom = repo(
  S.makeOnchainTransfersRepository,
);
export const recurringPaymentsRepositoryAtom = repo(
  S.makeRecurringPaymentsRepository,
);
export const listingsRepositoryAtom = repo(S.makeListingsRepository);
export const hiddenListingsRepositoryAtom = repo(
  S.makeHiddenListingsRepository,
);
export const pinnedListingsRepositoryAtom = repo(
  S.makePinnedListingsRepository,
);
export const peerListingsRepositoryAtom = repo(S.makePeerListingsRepository);
export const settingsRepositoryAtom = repo(S.makeSettingsRepository);
export const transactionsRepositoryAtom = repo(S.makeTransactionsRepository);
export const unknownSendersRepositoryAtom = repo(
  S.makeUnknownSendersRepository,
);
export const walletRepositoryAtom = repo(S.makeWalletRepository);

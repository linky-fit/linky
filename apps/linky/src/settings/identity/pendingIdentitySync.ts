import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { identityRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { deviceSecretStore } from "../../platform/secretStore";
import {
  syncPendingIdentitySwitch,
  type SyncedIdentityWrite,
} from "./storedIdentitySwitch";

/** Whether this start finished a switch an earlier one left, whose older synced row must not take the device back. */
export const finishedIdentitySwitchAtom = Atom.keepAlive(Atom.make(false));

/** Writes the synced identity row; resolves whether the store took it. */
export const writeSyncedIdentity =
  (registry: AtomRegistry.AtomRegistry) =>
  (identity: SyncedIdentityWrite): Promise<boolean> =>
    Effect.runPromise(AtomRegistry.getResult(registry, identityRepositoryAtom))
      .then((repository) => runWrite(repository.set(identity)))
      .then(
        (outcome) => outcome.ok,
        () => false,
      );

/** Writes the synced row of a switch boot finished; no other row is adopted until the next start. */
export const syncFinishedIdentitySwitch = (
  registry: AtomRegistry.AtomRegistry,
  identity: SyncedIdentityWrite,
): void => {
  registry.set(finishedIdentitySwitchAtom, true);
  void syncPendingIdentitySwitch(
    deviceSecretStore,
    identity,
    writeSyncedIdentity(registry),
  );
};

import { runWrite } from "@linky-fit/linky-core/lib/misc";
import { identityRepositoryAtom } from "@linky-fit/linky-core/state/session";
import { Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { deviceSecretStore } from "../../platform/storage";
import {
  syncPendingIdentitySwitch,
  type SyncedIdentityWrite,
} from "./storedIdentitySwitch";
export const finishedIdentitySwitchAtom = Atom.keepAlive(Atom.make(false));
export const syncFinishedIdentitySwitch = (
  registry: AtomRegistry.AtomRegistry,
  identity: SyncedIdentityWrite,
): void => {
  registry.set(finishedIdentitySwitchAtom, true);
  void syncPendingIdentitySwitch(deviceSecretStore, identity, (id) =>
    Effect.runPromise(AtomRegistry.getResult(registry, identityRepositoryAtom))
      .then((r) => runWrite(r.set(id)))
      .then(
        (r) => r.ok,
        () => false,
      ),
  );
};

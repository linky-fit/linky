import { AtomRegistry } from "@linky-fit/linkstr-react";
import type { Pubkey } from "@linky-fit/linkstr";
import type {
  ConnectedApp,
  makeConnectedAppsRepository,
} from "@linky-fit/linksync";
import { Effect, Option, Semaphore } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import { liveAtom } from "../session/live";
import { currentPubkeyAtom, externalSignerAtom } from "../session/session";
import { connectedAppsRepositoryAtom } from "../session/store";

const storedAppsAtom = liveAtom(connectedAppsRepositoryAtom, (r) => r);

/** Whose apps this device answers; an external signer connects its own. */
const ownerAtom = Atom.make((get) =>
  get(externalSignerAtom) === null ? get(currentPubkeyAtom) : null,
);

/** The apps the user logged in to with this identity on any device; null while loading. */
export const connectedAppsAtom = Atom.make(
  (get): ReadonlyArray<ConnectedApp> | null => {
    const owner = get(ownerAtom);
    if (owner === null) return [];
    const stored = Option.getOrNull(AsyncResult.value(get(storedAppsAtom)));
    return (
      stored?.flatMap((row) => (row.owner === owner ? [row.app] : [])) ?? null
    );
  },
);

export const connectedAppOf = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
): ConnectedApp | undefined =>
  registry.get(connectedAppsAtom)?.find((app) => app.id === id);

/** One change at a time, so the later of two quick taps is stored last. */
const changes = Semaphore.makeUnsafe(1);

/**
 * True once `connectedAppsAtom` shows the change; false when storage refused
 * it, so nothing changed.
 */
const changeStoredApps = (
  registry: AtomRegistry.AtomRegistry,
  change: (
    repository: ReturnType<typeof makeConnectedAppsRepository>,
    owner: Pubkey,
  ) => Effect.Effect<unknown, unknown>,
): Promise<boolean> =>
  Effect.gen(function* () {
    const owner = registry.get(ownerAtom);
    if (owner === null) return false;
    const repository = yield* AtomRegistry.getResult(
      registry,
      connectedAppsRepositoryAtom,
    );
    if ((yield* change(repository, owner)) === false) return false;
    registry.refresh(storedAppsAtom);
    yield* AtomRegistry.getResult(registry, storedAppsAtom, {
      suspendOnWaiting: true,
    });
    return true;
  }).pipe(
    changes.withPermit,
    Effect.catchCause(() => Effect.succeed(false)),
    Effect.runPromise,
  );

/** An app connecting again replaces its old connection. False when storage refused it. */
export const addConnectedApp = async (
  registry: AtomRegistry.AtomRegistry,
  app: ConnectedApp,
): Promise<boolean> => {
  const added = await changeStoredApps(registry, (repository, owner) =>
    repository.add(owner, app),
  );
  if (!added) return false;
  reportAppLog({
    tag: "connectedApps.connected",
    summary: `Connected ${app.name ?? "an app"} over NIP-46`,
    links: { pubkey: app.clientPubkey },
    payload: { name: app.name, url: app.url, relays: app.relays },
  });
  return true;
};

/** Allows or revokes what the app may do without asking. False when storage refused it. */
export const setConnectedAppPermissions = async (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  permissions: ReadonlyArray<string>,
  allowed: boolean,
): Promise<boolean> => {
  const app = connectedAppOf(registry, id);
  if (app === undefined) return false;
  const saved = await changeStoredApps(registry, (repository, owner) =>
    repository.setPermissions(owner, id, permissions, allowed),
  );
  if (!saved) return false;
  reportAppLog({
    tag: "connectedApps.permissionsChanged",
    summary: `Changed what ${app.name ?? "an app"} may do without asking`,
    links: { pubkey: app.clientPubkey },
    payload: { permissions, allowed },
  });
  return true;
};

export type DisconnectReason = "user" | "logout" | "undelivered";

/** False when storage refused it, so the app stays connected and listed. */
export const removeConnectedApp = async (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  reason: DisconnectReason,
): Promise<boolean> => {
  const app = connectedAppOf(registry, id);
  if (app === undefined) return true;
  const removed = await changeStoredApps(registry, (repository, owner) =>
    repository.remove(owner, app),
  );
  if (!removed) return false;
  reportAppLog({
    tag: "connectedApps.disconnected",
    summary: `Disconnected ${app.name ?? "an app"}`,
    links: { pubkey: app.clientPubkey },
    payload: { reason },
  });
  return true;
};

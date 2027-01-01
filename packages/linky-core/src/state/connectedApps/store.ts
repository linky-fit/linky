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

/** The apps the user logged in to with this identity on any device. */
export const connectedAppsAtom = Atom.make(
  (get): ReadonlyArray<ConnectedApp> => {
    const owner = get(ownerAtom);
    const stored = Option.getOrNull(AsyncResult.value(get(storedAppsAtom)));
    return (stored ?? []).flatMap((row) =>
      row.owner === owner ? [row.app] : [],
    );
  },
);

export const connectedAppOf = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
): ConnectedApp | undefined =>
  registry.get(connectedAppsAtom).find((app) => app.id === id);

/** One change at a time, so each starts from what the one before it stored. */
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

/** False when storage refused it. */
const updateConnectedApp = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  update: (app: ConnectedApp) => ConnectedApp,
): Promise<boolean> =>
  changeStoredApps(registry, (repository, owner) => {
    const app = connectedAppOf(registry, id);
    return app === undefined
      ? Effect.succeed(false)
      : repository.update(owner, update(app));
  });

/** False when storage refused it. */
export const allowConnectedApp = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  permission: string,
): Promise<boolean> =>
  updateConnectedApp(registry, id, (app) => ({
    ...app,
    permissions: [...new Set([...app.permissions, permission])],
  }));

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

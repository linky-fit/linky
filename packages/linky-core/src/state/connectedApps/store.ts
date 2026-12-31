import type { AtomRegistry } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import {
  connectedAppsKey,
  readConnectedApps,
  writeConnectedApps,
  type ConnectedApp,
} from "../../lib/connectedApps";
import { platformAtom } from "../platform";
import { currentPubkeyAtom, externalSignerAtom } from "../session/session";

const storedAppsAtom = Atom.family((pubkey: string) =>
  Atom.keepAlive(
    Atom.writable(
      (get): ReadonlyArray<ConnectedApp> => {
        const { kv } = get(platformAtom);
        const unsubscribe = kv.onChangedElsewhere?.(
          connectedAppsKey(pubkey),
          () => get.setSelf(readConnectedApps(kv, pubkey)),
        );
        if (unsubscribe) get.addFinalizer(unsubscribe);
        return readConnectedApps(kv, pubkey);
      },
      (ctx, apps: ReadonlyArray<ConnectedApp>) => ctx.setSelf(apps),
    ),
  ),
);

/** The apps the user logged in to with this identity; an external signer connects its own. */
export const connectedAppsAtom = Atom.make(
  (get): ReadonlyArray<ConnectedApp> => {
    const pubkey = get(currentPubkeyAtom);
    return pubkey === null || get(externalSignerAtom) !== null
      ? []
      : get(storedAppsAtom(pubkey));
  },
);

export const connectedAppOf = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
): ConnectedApp | undefined =>
  registry.get(connectedAppsAtom).find((app) => app.id === id);

/**
 * Changes the stored list, not this tab's copy, which another tab may have
 * outdated. False when storage refused it, so nothing changed.
 */
const updateConnectedApps = (
  registry: AtomRegistry.AtomRegistry,
  update: (apps: ReadonlyArray<ConnectedApp>) => ReadonlyArray<ConnectedApp>,
): boolean => {
  const pubkey = registry.get(currentPubkeyAtom);
  if (pubkey === null) return false;
  const { kv } = registry.get(platformAtom);
  const apps = update(readConnectedApps(kv, pubkey));
  const stored = writeConnectedApps(kv, pubkey, apps);
  if (stored) registry.set(storedAppsAtom(pubkey), apps);
  return stored;
};

/** An app connecting again replaces its old connection. False when storage refused it. */
export const addConnectedApp = (
  registry: AtomRegistry.AtomRegistry,
  app: ConnectedApp,
): boolean => {
  const added = updateConnectedApps(registry, (apps) => [
    ...apps.filter(({ clientPubkey }) => clientPubkey !== app.clientPubkey),
    app,
  ]);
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
export const allowConnectedApp = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  permission: string,
): boolean =>
  updateConnectedApps(registry, (apps) =>
    apps.map((app) =>
      app.id === id && !app.permissions.includes(permission)
        ? { ...app, permissions: [...app.permissions, permission] }
        : app,
    ),
  );

export type DisconnectReason = "user" | "logout" | "undelivered";

/** False when storage refused it, so the app stays connected and listed. */
export const removeConnectedApp = (
  registry: AtomRegistry.AtomRegistry,
  id: string,
  reason: DisconnectReason,
): boolean => {
  const app = connectedAppOf(registry, id);
  if (app === undefined) return true;
  const removed = updateConnectedApps(registry, (apps) =>
    apps.filter((a) => a.id !== id),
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

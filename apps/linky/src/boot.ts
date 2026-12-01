import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import {
  loadSession,
  type SessionState,
} from "@linky-fit/linky-core/platform/session";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import {
  evoluRelaySettingsAtom,
  openSessionEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { finishPendingEvoluWipe } from "./evoluWipe";
import { appInspector } from "./inspector/appInspector";
import { finishPendingSignOut } from "./platform/deviceData";
import { showAppLanguage } from "./platform/appLanguage";
import { createEvoluRun } from "./platform/evoluRun";
import { makePlatformPorts } from "./platform/ports";
import { deviceSecretStore } from "./platform/secretStore";
import { syncFinishedIdentitySwitch } from "./settings/identity/pendingIdentitySync";
import { resolvePendingIdentitySwitch } from "./settings/identity/storedIdentitySwitch";

export interface Booted {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly session: SessionState;
  /** A restored account whose data has not arrived from the Evolu relays yet. */
  readonly awaitingHydration: boolean;
}

const awaitsHydration = (ports: PlatformPorts, session: SessionState) => {
  const mnemonic =
    session._tag === "SignedIn" ? session.secrets.appMnemonic : null;
  const owner = mnemonic ? appOwnerFromMnemonic(mnemonic) : null;
  return owner !== null && isAwaitingFirstHydration(ports.kv, owner.id);
};

/** Reads the session and, signed in, opens its database; null when the app reloads instead. */
export const boot = async (): Promise<Booted | null> => {
  const ports = makePlatformPorts();
  appInspector.configure({ kv: ports.kv, isDev: ports.config.isDev });
  const pendingSignOut = await finishPendingSignOut(ports);
  if (pendingSignOut === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  // An unreadable record stays for a start that can read it.
  const finishedSwitch =
    pendingSignOut === "none"
      ? await resolvePendingIdentitySwitch(deviceSecretStore, ports.kv).catch(
          () => null,
        )
      : null;
  const session: SessionState =
    pendingSignOut === "secretsUnavailable"
      ? { _tag: "SecretsUnavailable", cause: "logout pending" }
      : await loadSession(ports);
  const registry = makeAppRegistry({ ports, session });
  // Before the first render, which may format without naming a language.
  showAppLanguage(registry.get(displayPrefsAtom).lang);
  // Built on every boot: building it migrates the stored relay list once.
  const evoluRelays = registry.get(evoluRelaySettingsAtom);
  const wipe = await finishPendingEvoluWipe(
    ports.kv,
    session,
    evoluRelays.activeUrls(),
  );
  if (wipe === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  if (session._tag !== "SignedIn")
    return { registry, session, awaitingHydration: false };
  const awaitingHydration = awaitsHydration(ports, session);
  await openSessionEvolu(registry, createEvoluRun(), { memoryOnly: false });
  if (finishedSwitch !== null)
    syncFinishedIdentitySwitch(registry, finishedSwitch);
  return { registry, session, awaitingHydration };
};

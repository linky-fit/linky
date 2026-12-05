import {
  stopNativeBeacon,
  stopNativeBeaconConfirmed,
} from "./beacon/beaconStore";
import { forgetOtherIdentitysBeaconKeys } from "./beacon/identityChange";
import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import {
  loadSession,
  type SessionState,
} from "@linky-fit/linky-core/platform/session";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { evoluRelaySettingsAtom } from "@linky-fit/linky-core/state/session/evolu";
import { readPendingEvoluWipe } from "@linky-fit/linky-core/lib/evoluWipe";
import type { AtomRegistry } from "effect/reactivity";
import { finishPendingEvoluWipe } from "./evoluWipe";
import { appInspector } from "./inspector/appInspector";
import {
  discardLinkCachedBeforeSignOut,
  discardLinkCachedBeforeSwitch,
} from "./links/forgetInboundLinks";
import { finishPendingSignOut, isSignOutPending } from "./platform/deviceData";
import { clearLocalFileCopies } from "./platform/localFiles";
import { showAppLanguage } from "./platform/appLanguage";
import {
  beginBoot,
  holdWalletWorkForWipe,
  openBootEvolu,
  prepareBootStorage,
  recordBootStage,
  reloadWhenAnotherTabWipes,
} from "./platform/bootGuard";
import { makePlatformPorts } from "./platform/ports";
import { mirrorPushNsec } from "./platform/pushNsecMirror";
import { deviceSecretStore } from "./platform/secretStore";
import { syncFinishedIdentitySwitch } from "./settings/identity/pendingIdentitySync";
import {
  type PendingIdentitySwitch,
  resolvePendingIdentitySwitch,
} from "./settings/identity/storedIdentitySwitch";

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

/** The npub a session runs on; null when it reads no identity. */
const npubOf = (session: SessionState): string | null => {
  const identity =
    session._tag === "SignedIn"
      ? identityFromNsec(session.secrets.nsec.trim())
      : null;
  return identity === null ? null : encodeNpub(identity.pubkey);
};

/** The pubkey a session runs on, hex; null when it reads no identity. */
const pubkeyOf = (session: SessionState): string | null =>
  session._tag === "SignedIn"
    ? (identityFromNsec(session.secrets.nsec.trim())?.pubkey ?? null)
    : null;

/** Reads the session and, signed in, opens its database; null when the app reloads instead. */
export const boot = async (): Promise<Booted | null> => {
  beginBoot();
  const ports = makePlatformPorts();
  discardLinkCachedBeforeSignOut(isSignOutPending());
  appInspector.configure({ kv: ports.kv, isDev: ports.config.isDev });
  recordBootStage("logout-wipe");
  const pendingSignOut = await finishPendingSignOut(ports);
  // A sign-out and an identity switch both restart into this, so no copy of a file outlives the identity it belonged to.
  await clearLocalFileCopies();
  if (pendingSignOut === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  reloadWhenAnotherTabWipes(ports.lifecycle.reload);
  recordBootStage("storage-compat");
  const memoryOnly = await prepareBootStorage();
  recordBootStage("load-session");
  const pendingSwitch =
    pendingSignOut === "none"
      ? await resolvePendingIdentitySwitch(
          ports.secrets.read,
          deviceSecretStore,
          ports.kv,
          stopNativeBeaconConfirmed,
        ).catch(
          (): PendingIdentitySwitch => ({
            _tag: "Unavailable",
            cause: "a store refused to settle it",
          }),
        )
      : null;
  const session: SessionState =
    pendingSignOut === "secretsUnavailable"
      ? { _tag: "SecretsUnavailable", cause: "logout pending" }
      : pendingSwitch?._tag === "Unavailable"
        ? {
            _tag: "SecretsUnavailable",
            cause: `identity switch pending: ${pendingSwitch.cause}`,
          }
        : await loadSession(ports);
  mirrorPushNsec(session);
  discardLinkCachedBeforeSwitch(ports.kv, npubOf(session));
  forgetOtherIdentitysBeaconKeys(ports.kv, pubkeyOf(session));
  const registry = makeAppRegistry({ ports, session });
  // Before the first render, which may format without naming a language.
  showAppLanguage(registry.get(displayPrefsAtom).lang);
  // Built on every boot: building it migrates the stored relay list once.
  const evoluRelays = registry.get(evoluRelaySettingsAtom);
  // A temporary session leaves the wipe for a page load that opens the device's database.
  const wipe =
    !memoryOnly && readPendingEvoluWipe(ports.kv) !== null
      ? await holdWalletWorkForWipe((startRun) => {
          recordBootStage("evolu-wipe");
          return finishPendingEvoluWipe(
            ports.kv,
            session,
            evoluRelays.activeUrls(),
            startRun,
          );
        })
      : "none";
  if (wipe === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  if (session._tag !== "SignedIn") {
    stopNativeBeacon();
    return { registry, session, awaitingHydration: false };
  }
  const awaitingHydration = awaitsHydration(ports, session);
  recordBootStage("open-evolu");
  await openBootEvolu(registry, memoryOnly);
  if (pendingSwitch?._tag === "Finished")
    syncFinishedIdentitySwitch(registry, pendingSwitch.identity);
  return { registry, session, awaitingHydration };
};

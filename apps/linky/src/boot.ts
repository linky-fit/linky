import {
  stopNativeBeacon,
  stopNativeBeaconConfirmed,
} from "./beacon/beaconStore";
import { forgetOtherIdentitysBeaconKeys } from "./beacon/identityChange";
import { externalSignerAtom } from "@linky-fit/linky-core/state/session/session";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { toastCommandsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { withSignerBlockList } from "@linky-fit/linky-core/lib/blockList";
import { readSigner } from "./platform/nip55";
import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import type { Distribution } from "@linky-fit/linky-core/platform/features";
import {
  loadSession,
  type SessionState,
} from "@linky-fit/linky-core/platform/session";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { contactRowsResultAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { evoluRelaySettingsAtom } from "@linky-fit/linky-core/state/session/evolu";
import { readPendingEvoluWipe } from "@linky-fit/linky-core/lib/evoluWipe";
import { diag } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import type { AtomRegistry } from "effect/reactivity";
import { finishPendingEvoluWipe } from "./evoluWipe";
import { appInspector } from "./inspector/appInspector";
import {
  discardLinkCachedBeforeSignOut,
  discardLinkCachedBeforeSwitch,
} from "./links/forgetInboundLinks";
import { handOverCapacitorSecrets } from "./platform/capacitorSecretHandover";
import { capacitorSecrets } from "./platform/capacitorSecrets";
import { finishPendingSignOut, isSignOutPending } from "./platform/deviceData";
import { attachmentOwnerAtom } from "./files/decryptedImages";
import { clearOtherCiphertextCaches } from "./platform/ciphertextCache";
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
import { distributionReady } from "./platform/distribution";
import { setAppBadge } from "./push/appBadge";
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

/** The pubkey a session runs on, hex; null when it reads no identity. */
const pubkeyOf = (session: SessionState) =>
  session._tag === "SignedIn"
    ? (identityFromNsec(session.secrets.nsec.trim())?.pubkey ?? null)
    : null;

/** Times boot's stages, each from the end of the one before, for its `perf.boot` row. */
const bootClock = (startedAt: number, distribution: Distribution) => {
  let lapStartedAt = performance.now();
  const stagesMs: Record<string, number> = {};
  return {
    lap: (stage: string) => {
      const now = performance.now();
      stagesMs[stage] = Math.round(now - lapStartedAt);
      diag("boot.stage", { stage, ms: stagesMs[stage] });
      lapStartedAt = now;
    },
    report: (session: SessionState, memoryOnly: boolean) => {
      diag("boot.done", {
        session: session._tag,
        memoryOnly,
        totalMs: Math.round(performance.now() - startedAt),
      });
      if (!getInspectorEmissionEnabled()) return;
      const totalMs = Math.round(performance.now() - startedAt);
      reportAppLog({
        tag: "perf.boot",
        summary: `Boot finished in ${totalMs} ms (${session._tag})`,
        payload: {
          totalMs,
          ...stagesMs,
          memoryOnly,
          sessionTag: session._tag,
          distribution,
        },
      });
    },
  };
};

/** Reads the session and, signed in, opens its database; null when the app reloads instead. */
export const boot = async (): Promise<Booted | null> => {
  const startedAt = performance.now();
  beginBoot();
  const distribution = await distributionReady;
  const ports = makePlatformPorts();
  discardLinkCachedBeforeSignOut(isSignOutPending());
  appInspector.configure({ kv: ports.kv, isDev: ports.config.isDev });
  recordBootStage("logout-wipe");
  const clock = bootClock(startedAt, distribution);
  const pendingSignOut = await finishPendingSignOut(ports);
  clock.lap("logoutWipeMs");
  // A sign-out and an identity switch both restart into this, so no copy of a file outlives the identity it belonged to.
  await clearLocalFileCopies();
  clock.lap("clearFilesMs");
  if (pendingSignOut === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  reloadWhenAnotherTabWipes(ports.lifecycle.reload);
  recordBootStage("storage-compat");
  const memoryOnly = await prepareBootStorage();
  clock.lap("storageCompatMs");
  recordBootStage("load-session");
  if (pendingSignOut === "none")
    await handOverCapacitorSecrets({
      legacy: capacitorSecrets,
      ports,
      store: deviceSecretStore,
    });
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
  clock.lap("pendingSwitchMs");
  let session: SessionState =
    pendingSignOut === "secretsUnavailable"
      ? { _tag: "SecretsUnavailable", cause: "logout pending" }
      : pendingSwitch?._tag === "Unavailable"
        ? {
            _tag: "SecretsUnavailable",
            cause: `identity switch pending: ${pendingSwitch.cause}`,
          }
        : await loadSession(ports);
  let signer = null;
  try {
    const local = pubkeyOf(session);
    if (local)
      signer = readSigner(local, () => {
        const { lang } = registry.get(displayPrefsAtom);
        registry
          .get(toastCommandsAtom)
          .pushToast(translations[lang].signerUnavailable);
      });
  } catch {
    session = {
      _tag: "SecretsUnavailable",
      cause: "External identity unavailable",
    };
  }
  mirrorPushNsec(session);
  if (session._tag === "SignedOut") void setAppBadge(null);
  clock.lap("loadSessionMs");
  const pubkey = signer?.pubkey ?? pubkeyOf(session);
  discardLinkCachedBeforeSwitch(
    ports.kv,
    pubkey === null ? null : encodeNpub(pubkey),
  );
  forgetOtherIdentitysBeaconKeys(ports.kv, pubkey);
  clock.lap("identityMs");
  const registry = makeAppRegistry({
    ports: signer
      ? { ...ports, kv: withSignerBlockList(ports.kv, signer.pubkey) }
      : ports,
    session,
  });
  if (signer) registry.set(externalSignerAtom, signer);
  if (!memoryOnly && session._tag !== "SecretsUnavailable")
    void clearOtherCiphertextCaches(registry.get(attachmentOwnerAtom)).catch(
      () => undefined,
    );
  // Before the first render, which may format without naming a language.
  showAppLanguage(registry.get(displayPrefsAtom).lang);
  // Built on every boot: building it migrates the stored relay list once.
  const evoluRelays = registry.get(evoluRelaySettingsAtom);
  clock.lap("registryMs");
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
  clock.lap("evoluWipeMs");
  if (session._tag !== "SignedIn") {
    stopNativeBeacon();
    clock.report(session, memoryOnly);
    return { registry, session, awaitingHydration: false };
  }
  const awaitingHydration = awaitsHydration(ports, session);
  recordBootStage("open-evolu");
  await openBootEvolu(registry, memoryOnly);
  // Read as they arrive: a read made later waits for the whole rest of the account.
  if (awaitingHydration) registry.mount(contactRowsResultAtom);
  clock.lap("openEvoluMs");
  if (pendingSwitch?._tag === "Finished")
    syncFinishedIdentitySwitch(registry, pendingSwitch.identity);
  clock.report(session, memoryOnly);
  return { registry, session, awaitingHydration };
};

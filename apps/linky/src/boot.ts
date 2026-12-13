import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import { diag } from "@linky-fit/linky-core/diagnostics";
import {
  getInspectorEmissionEnabled,
  reportAppLog,
} from "@linky-fit/linky-core/inspector";
import { readPendingEvoluWipe } from "@linky-fit/linky-core/lib/migrations";
import { loadSession, type SessionState } from "@linky-fit/linky-core/platform";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { evoluRelaySettingsAtom } from "@linky-fit/linky-core/state/session";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell";
import type { AtomRegistry } from "effect/reactivity";
import {
  stopNativeBeacon,
  stopNativeBeaconConfirmed,
} from "./beacon/beaconStore";
import { forgetOtherIdentitysBeaconKeys } from "./beacon/identityChange";
import { finishPendingEvoluWipe } from "./evoluWipe";
import { appInspector } from "./inspector/inspector";
import {
  discardLinkCachedBeforeSignOut,
  discardLinkCachedBeforeSwitch,
} from "./links/pendingLinks";
import { showAppLanguage } from "./platform/device";
import * as BootG from "./platform/bootGuard";
import {
  finishPendingSignOut,
  isSignOutPending,
  makePlatformPorts,
} from "./platform/ports";
import { deviceSecretStore, mirrorPushNsec } from "./platform/storage";
import { clearLocalFileCopies } from "./platform/files";
import { syncFinishedIdentitySwitch } from "./settings/identity/pendingIdentitySync";
import {
  resolvePendingIdentitySwitch,
  type PendingIdentitySwitch,
} from "./settings/identity/storedIdentitySwitch";
export interface Booted {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly session: SessionState;
  readonly awaitingHydration: boolean;
}
export const boot = async (): Promise<Booted | null> => {
  const startedAt = performance.now();
  let lapAt = startedAt;
  const stagesMs: Record<string, number> = {};
  const lap = (stage: string) => {
    const now = performance.now();
    stagesMs[stage] = Math.round(now - lapAt);
    diag("boot.stage", { stage, ms: stagesMs[stage] });
    lapAt = now;
  };
  const finish = (session: SessionState, memoryOnly: boolean) => {
    const totalMs = Math.round(performance.now() - startedAt);
    diag("boot.done", { session: session._tag, memoryOnly, totalMs });
    if (getInspectorEmissionEnabled())
      reportAppLog({
        tag: "perf.boot",
        summary: `Boot finished in ${totalMs} ms (${session._tag})`,
        payload: { totalMs, ...stagesMs, memoryOnly, sessionTag: session._tag },
      });
  };
  BootG.beginBoot();
  const ports = makePlatformPorts();
  discardLinkCachedBeforeSignOut(isSignOutPending());
  appInspector.configure({ kv: ports.kv, isDev: ports.config.isDev });
  BootG.recordBootStage("logout-wipe");
  const pendingSignOut = await finishPendingSignOut(ports);
  lap("logoutWipeMs");
  await clearLocalFileCopies();
  lap("clearFilesMs");
  if (pendingSignOut === "restart") {
    ports.lifecycle.reload();
    return null;
  }
  BootG.reloadWhenAnotherTabWipes(ports.lifecycle.reload);
  BootG.recordBootStage("storage-compat");
  const memoryOnly = await BootG.prepareBootStorage();
  lap("storageCompatMs");
  BootG.recordBootStage("load-session");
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
  lap("pendingSwitchMs");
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
  lap("loadSessionMs");
  const pubkey =
    session._tag === "SignedIn"
      ? (identityFromNsec(session.secrets.nsec.trim())?.pubkey ?? null)
      : null;
  discardLinkCachedBeforeSwitch(
    ports.kv,
    pubkey === null ? null : encodeNpub(pubkey),
  );
  forgetOtherIdentitysBeaconKeys(ports.kv, pubkey);
  lap("identityMs");
  const registry = makeAppRegistry({ ports, session });
  showAppLanguage(registry.get(displayPrefsAtom).lang);
  const evoluRelays = registry.get(evoluRelaySettingsAtom);
  lap("registryMs");
  const wipe =
    !memoryOnly && readPendingEvoluWipe(ports.kv) !== null
      ? await BootG.holdWalletWorkForWipe((startRun) => {
          BootG.recordBootStage("evolu-wipe");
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
  lap("evoluWipeMs");
  if (session._tag !== "SignedIn") {
    stopNativeBeacon();
    finish(session, memoryOnly);
    return { registry, session, awaitingHydration: false };
  }
  const owner = session.secrets.appMnemonic
    ? appOwnerFromMnemonic(session.secrets.appMnemonic)
    : null;
  const awaitingHydration =
    owner !== null && isAwaitingFirstHydration(ports.kv, owner.id);
  BootG.recordBootStage("open-evolu");
  await BootG.openBootEvolu(registry, memoryOnly);
  lap("openEvoluMs");
  if (pendingSwitch?._tag === "Finished")
    syncFinishedIdentitySwitch(registry, pendingSwitch.identity);
  finish(session, memoryOnly);
  return { registry, session, awaitingHydration };
};

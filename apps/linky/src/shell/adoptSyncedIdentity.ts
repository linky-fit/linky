import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { SyncedNostrIdentity } from "@linky-fit/linky-core/lib/syncedNostrIdentity";
import type {
  LifecyclePort,
  SecretsPort,
} from "@linky-fit/linky-core/platform/ports";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";

/**
 * Makes the identity another device switched to this device's active one and
 * restarts into it once its nsec reads back; a store that did not keep it
 * leaves the adoption to the next launch.
 */
export const adoptSyncedIdentity = async (
  ports: {
    readonly secrets: Pick<SecretsPort, "persistActiveNsec" | "read">;
    readonly lifecycle: Pick<LifecyclePort, "reload">;
  },
  identity: SyncedNostrIdentity,
): Promise<void> => {
  const payload = { source: identity.source };
  reportAppLog({
    tag: "identity.syncedAdopted",
    summary: `Restarting into the ${identity.source} identity another device made active`,
    payload,
  });
  const stored = await ports.secrets
    .persistActiveNsec({
      identitySource: identity.source,
      nsec: identity.nsec,
      switchedAtSec: identity.switchedAtSec,
    })
    .then(
      () => ports.secrets.read(NOSTR_NSEC_STORAGE_KEY),
      () => null,
    );
  if (stored?._tag === "Found" && stored.value === identity.nsec) {
    ports.lifecycle.reload();
    return;
  }
  reportAppLog({
    tag: "identity.syncedAdoptionFailed",
    summary:
      "The device did not keep the identity another device made active; the next launch tries again",
    payload,
  });
};

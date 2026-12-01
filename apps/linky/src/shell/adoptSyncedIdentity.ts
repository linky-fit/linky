import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  syncedNostrIdentityMatchesLocal,
  type SyncedNostrIdentity,
} from "@linky-fit/linky-core/lib/syncedNostrIdentity";
import type {
  KeyValuePort,
  LifecyclePort,
  SecretsPort,
} from "@linky-fit/linky-core/platform/ports";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import {
  getInitialNostrIdentitySource,
  getInitialNostrIdentitySwitchedAtSec,
} from "@linky-fit/linky-core/utils/storage";
import {
  forgetCachedLinkAtNextStart,
  forgetInboundLinks,
} from "../links/forgetInboundLinks";

/**
 * Makes the identity another device switched to this device's active one and
 * restarts into it once boot would read it back as adopted: the nsec, the
 * identity source and the switch time. A link waiting for the old identity is
 * forgotten, and the next start discards one the system cached until then. A
 * store that did not keep one of them leaves the adoption to the next launch.
 */
export const adoptSyncedIdentity = async (
  ports: {
    readonly secrets: Pick<SecretsPort, "persistActiveNsec" | "read">;
    readonly kv: Pick<
      KeyValuePort,
      "getItem" | "setItem" | "removeItem" | "trySetItem"
    >;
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
  const stored = forgetCachedLinkAtNextStart(ports.kv)
    ? await ports.secrets
        .persistActiveNsec({
          identitySource: identity.source,
          nsec: identity.nsec,
          switchedAtSec: identity.switchedAtSec,
        })
        .then(
          () => ports.secrets.read(NOSTR_NSEC_STORAGE_KEY),
          () => null,
        )
    : null;
  if (
    stored?._tag === "Found" &&
    syncedNostrIdentityMatchesLocal(identity, {
      nsec: stored.value,
      source: getInitialNostrIdentitySource(ports.kv),
      switchedAtSec: getInitialNostrIdentitySwitchedAtSec(ports.kv),
    })
  ) {
    forgetInboundLinks();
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

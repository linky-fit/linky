import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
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
  keepCachedLinkAtNextStart,
} from "../links/forgetInboundLinks";

/**
 * Makes the identity another device switched to this device's active one and
 * restarts into it once boot would read it back as adopted: the nsec, the
 * identity source and the switch time. A link waiting for the old identity is
 * forgotten, and the next start discards one the system cached until then. A
 * store that did not keep one of them leaves the adoption, and the record of
 * the cached link, to the next launch. True when it restarts.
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
): Promise<boolean> => {
  const payload = { source: identity.source };
  reportAppLog({
    tag: "identity.syncedAdopted",
    summary: `Restarting into the ${identity.source} identity another device made active`,
    payload,
  });
  const adopted = identityFromNsec(identity.nsec);
  const persisted =
    adopted !== null &&
    forgetCachedLinkAtNextStart(ports.kv, encodeNpub(adopted.pubkey)) &&
    (await ports.secrets
      .persistActiveNsec({
        identitySource: identity.source,
        nsec: identity.nsec,
        switchedAtSec: identity.switchedAtSec,
      })
      .then(
        () => true,
        () => false,
      ));
  const stored = await ports.secrets.read(NOSTR_NSEC_STORAGE_KEY);
  const storedNsec = stored._tag === "Found" ? stored.value : null;
  if (
    persisted &&
    storedNsec !== null &&
    syncedNostrIdentityMatchesLocal(identity, {
      nsec: storedNsec,
      source: getInitialNostrIdentitySource(ports.kv),
      switchedAtSec: getInitialNostrIdentitySwitchedAtSec(ports.kv),
    })
  ) {
    forgetInboundLinks();
    ports.lifecycle.reload();
    return true;
  }
  // A new nsec stored without its markers is what the next start runs on; that start settles the record.
  if (storedNsec !== identity.nsec) keepCachedLinkAtNextStart(ports.kv);
  reportAppLog({
    tag: "identity.syncedAdoptionFailed",
    summary:
      "The device did not keep the identity another device made active; the next launch tries again",
    payload,
  });
  return false;
};

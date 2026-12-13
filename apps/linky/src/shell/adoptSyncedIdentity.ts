import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import * as LMisc from "@linky-fit/linky-core/lib/misc";
import type * as Plat from "@linky-fit/linky-core/platform";
import * as U from "@linky-fit/linky-core/utils";
import * as PL from "../links/pendingLinks";
type Ports = {
  readonly secrets: Pick<Plat.SecretsPort, "persistActiveNsec" | "read">;
  readonly kv: Pick<
    Plat.KeyValuePort,
    "getItem" | "setItem" | "removeItem" | "trySetItem"
  >;
  readonly lifecycle: Pick<Plat.LifecyclePort, "reload">;
};
export const adoptSyncedIdentity = async (
  { secrets, kv, lifecycle }: Ports,
  id: LMisc.SyncedNostrIdentity,
): Promise<boolean> => {
  const payload = { source: id.source };
  reportAppLog({
    tag: "identity.syncedAdopted",
    summary: `Restarting into the ${id.source} identity another device made active`,
    payload,
  });
  const adopted = identityFromNsec(id.nsec);
  const persisted =
    adopted !== null &&
    PL.forgetCachedLinkAtNextStart(kv, encodeNpub(adopted.pubkey)) &&
    (await secrets
      .persistActiveNsec({
        identitySource: id.source,
        nsec: id.nsec,
        switchedAtSec: id.switchedAtSec,
      })
      .then(
        () => true,
        () => false,
      ));
  const stored = await secrets.read(U.NOSTR_NSEC_STORAGE_KEY);
  const storedNsec = stored._tag === "Found" ? stored.value : null;
  if (
    persisted &&
    storedNsec !== null &&
    LMisc.syncedNostrIdentityMatchesLocal(id, {
      nsec: storedNsec,
      source: U.getInitialNostrIdentitySource(kv),
      switchedAtSec: U.getInitialNostrIdentitySwitchedAtSec(kv),
    })
  ) {
    PL.forgetInboundLinks();
    lifecycle.reload();
    return true;
  }
  if (storedNsec !== id.nsec) PL.keepCachedLinkAtNextStart(kv);
  reportAppLog({
    tag: "identity.syncedAdoptionFailed",
    summary:
      "The device did not keep the identity another device made active; the next launch tries again",
    payload,
  });
  return false;
};

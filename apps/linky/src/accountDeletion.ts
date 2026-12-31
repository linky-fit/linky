import {
  deleteLinkyRows,
  hasPaymentRisk,
  makeIdentityRepository,
  makeSettingsRepository,
  makeTransactionsRepository,
  makeOnchainTransfersRepository,
  type LinkyStore,
} from "@linky-fit/linksync";
import {
  identityFromNsec,
  isPubkey,
  PrivateContacts,
  Profiles,
  RelayLists,
  runLinkstr,
} from "@linky-fit/linkstr";
import {
  onchainTransferView,
  isFinishedOnchainTransferPhase,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import {
  paidAtSecByRequestId,
  receivedSatByRequestId,
} from "@linky-fit/linky-core/lib/paymentRequestStatus";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { parseRestoreInput } from "@linky-fit/linky-core/lib/accountSetup";
import { loadSession } from "@linky-fit/linky-core/platform/session";
import { readAllPendingOwnAddressClaims } from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { makeNpubCashAuthHeader } from "@linky-fit/linky-core/state/wallet/npubCash";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  evoluAtom,
  evoluRelaySettingsAtom,
  type OpenedEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { isLaneMigrationDoneLocally } from "@linky-fit/linky-core/lib/laneToShardMigration";
import {
  externalSignerAtom,
  sessionAtom,
} from "@linky-fit/linky-core/state/session/session";
import { readLinkyStore } from "@linky-fit/linky-core/state/session/store";
import {
  LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX,
  LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { linkstrRelayPolicy } from "@linky-fit/linky-core/lib/linkstrConfig";
import {
  makeNostrRelays,
  relayIdentity,
} from "@linky-fit/linky-core/utils/nostrRelays";
import { recommendedRelaysAtom } from "@linky-fit/linky-core/state/messages/relays";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { Effect, Schema } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import { withWalletPaused } from "./platform/bootGuard";
import { pushServerUrl } from "./platform/config";
import { walletWorkSettlesWithin } from "./platform/walletWork";
import { proveOwnership, postJson } from "./push/pushServer";
import { signOut } from "./signOut";

type Registry = AtomRegistry.AtomRegistry;
const report = (stage: string) =>
  reportAppLog({
    tag: "auth.accountDeletion",
    summary: `Account deletion: ${stage}`,
    payload: { stage },
  });

// Hydration latches after one relay answers. Deletion needs a new, clean round on every route.
async function syncAll(
  store: LinkyStore,
  { run, evolu }: OpenedEvolu,
  relayCount: number,
) {
  const owners = await Effect.runPromise(store.prepareFullSync());
  const start = Date.now();
  for (const { id } of owners) evolu.requestSync(id);
  while (Date.now() - start < 30000) {
    const tenant = run.deps.syncState
      .get()
      ?.tenants.find((t) => t.name === evolu.name);
    if (
      tenant?.type === "Active" &&
      owners.every(({ id }) => {
        const owner = tenant.owners.find((o) => o.ownerId === id);
        return (
          owner?.type === "Writable" &&
          owner.routes.length === relayCount &&
          owner.routes.every(
            (r) => r.type === "Complete" && r.completeAt > start,
          )
        );
      })
    ) {
      const current = await Effect.runPromise(store.prepareFullSync());
      if (
        current.length !== owners.length ||
        current.some((o) => !owners.some((prev) => prev.id === o.id))
      )
        throw new Error("Shards changed");
      return;
    }
    await sleep(100);
  }
  throw new Error("Sync incomplete");
}

async function hasUnfinishedTransfer(store: LinkyStore) {
  const rows = await Effect.runPromise(
    store.rows("onchain", "onchainTransfer"),
  );
  if (!rows.length) return false;
  const transfers = await Effect.runPromise(
    makeOnchainTransfersRepository(store).all,
  );
  if (transfers.length !== rows.length) return true;
  const history = await Effect.runPromise(
    makeTransactionsRepository(store).all,
  );
  const payments = {
    paidAtSec: paidAtSecByRequestId(history),
    received: receivedSatByRequestId(history),
  };
  return transfers.some((row) => {
    if (!isPubkey(row.peerPubkey)) return true;
    const view = onchainTransferView(row, row.peerPubkey, payments);
    return !view || !isFinishedOnchainTransferPhase(view.phase);
  });
}

async function sameAccount(registry: Registry, store: LinkyStore) {
  const ports = registry.get(platformAtom);
  const session = registry.get(sessionAtom);
  const current = await loadSession(ports);
  if (
    session._tag !== "SignedIn" ||
    session.degraded ||
    current._tag !== "SignedIn" ||
    current.degraded ||
    !session.secrets.slip39Seed
  )
    return false;
  const restored = await parseRestoreInput(session.secrets.slip39Seed);
  if (restored._tag !== "Valid") return false;
  for (const secrets of [current.secrets, session.secrets]) {
    if (
      secrets.nsec !== restored.secrets.nsec ||
      secrets.appMnemonic !== restored.secrets.appMnemonic ||
      secrets.cashuMnemonic !== restored.secrets.cashuMnemonic
    )
      return false;
  }
  const attached = await ports.secrets.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
  const synced = await Effect.runPromise(makeIdentityRepository(store).current);
  return (
    attached._tag === "Missing" &&
    !ports.kv.getItem(NOSTR_ATTACHED_NSEC_STORAGE_KEY) &&
    (!synced || synced.nsec === session.secrets.nsec)
  );
}

const confirmed = Schema.is(Schema.Struct({ ok: Schema.Literal(true) }));
async function retireAddress(serverUrl: string, nsec: string) {
  const url = `${serverUrl}/api/v1/address`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      method: "DELETE",
      headers: {
        Authorization: await makeNpubCashAuthHeader(nsec, url, "DELETE"),
      },
      signal: controller.signal,
      redirect: "error",
    });
    if (response.status === 409) return "deleteAddressPending" as const;
    if (!response.ok || !confirmed(await response.json()))
      return "deleteRetry" as const;
    return null;
  } catch {
    return "deleteRetry" as const;
  } finally {
    clearTimeout(timeout);
  }
}

async function forgetPush(nsec: string) {
  const { proof } = await proveOwnership(pushServerUrl, nsec, "unsubscribe");
  const response = await postJson(`${pushServerUrl}/unsubscribe-all`, {
    pubkey: proof.pubkey,
    proofs: [proof],
  });
  if (!response.ok || !confirmed(await response.json()))
    throw new Error("Push removal failed");
}

// The deletion screen runs without the signed-in shell, including on a fresh browser restore.
async function withdrawNostr(registry: Registry, nsec: string) {
  const identity = identityFromNsec(nsec);
  if (!identity) throw new Error("Missing identity");
  const { config, kv } = registry.get(platformAtom);
  const relays = makeNostrRelays(config.nostrRelays);
  const cached = relays.loadCachedRelayLists(kv, identity.pubkey);
  const recommended = registry.get(recommendedRelaysAtom);
  const policy = (
    urls: readonly string[],
    markers: Readonly<Record<string, "read" | "write">> | undefined,
  ) => ({
    secretKey: identity.secretKey,
    ...linkstrRelayPolicy(
      config.nostrRelays,
      relays.withRecommendedNostrRelays(urls, recommended),
      { markers, dmRelays: undefined },
    ),
  });
  const bootstrap = policy(cached?.relayUrls ?? [], cached?.markers);
  const lists = await runLinkstr(
    bootstrap,
    Effect.flatMap(RelayLists, (service) =>
      service.fetchOwnRelayLists({ generalOnly: true }),
    ),
  ).catch(() => null);
  const target =
    lists?.relays?.length &&
    (lists.relaysUpdatedAt ?? 0) >= (cached?.relaysUpdatedAt ?? 0)
      ? policy(
          lists.relays.map((entry) => entry.relay),
          Object.fromEntries(
            lists.relays.flatMap(({ relay, marker }) =>
              marker ? [[relayIdentity(relay), marker] as const] : [],
            ),
          ),
        )
      : bootstrap;
  const receipts = await runLinkstr(
    target,
    Effect.gen(function* () {
      const profiles = yield* Profiles;
      const contacts = yield* PrivateContacts;
      const withdrawn = yield* profiles.withdrawProfileAndListings();
      return [...withdrawn, ...(yield* contacts.publish([]))];
    }),
  );
  report(
    receipts.every(
      (r) => r.results.length && r.results.every((result) => result.accepted),
    )
      ? "Nostr withdrawal accepted"
      : "Nostr withdrawal incomplete",
  );
}

const pendingPaymentPrefixes = [
  LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX,
  "linky.local.pendingTopupQuote.v1",
  "linky.local.pendingAutoswapClaim.v1",
  "linky.linkshu.value.linkshu.pending",
  "linky.linkshu.value.linkshu.lostSwap.",
];

export async function deleteAccount(registry: Registry) {
  report("confirmed");
  if (registry.get(externalSignerAtom))
    return "deleteDisconnectSigner" as const;
  const { kv, lifecycle, config } = registry.get(platformAtom);
  const session = registry.get(sessionAtom);
  const opened = registry.get(evoluAtom);
  const relays = registry.get(evoluRelaySettingsAtom);
  if (registry.get(evoluServersAtom).reloadRequired)
    return "evoluServersReloadHint" as const;
  const count = relays.configuredUrls().length;
  if (
    !opened ||
    opened.memoryOnly ||
    !opened.hasEvoluRelay ||
    count !== relays.activeUrls().length ||
    session._tag !== "SignedIn"
  )
    return "deleteSync" as const;
  const store = await readLinkyStore(registry);
  if (!(await Effect.runPromise(store.hydrated))) return "deleteSync" as const;
  const settings = makeSettingsRepository(store);
  // Legacy migration removal gate in linky-core/src/react/migrations/AGENTS.md.
  if (
    !isLaneMigrationDoneLocally(kv) &&
    !(await Effect.runPromise(settings.get("linkyAccountDeleted")))
  )
    return "deleteSync" as const;
  if (!(await walletWorkSettlesWithin(lifecycle, 30000)))
    return "deleteFunds" as const;
  if (!lifecycle.pauseWalletWork) return "deleteFunds" as const;
  let resume: () => void;
  try {
    resume = lifecycle.pauseWalletWork();
  } catch {
    return "deleteFunds" as const;
  }
  let marking = false;
  try {
    return await withWalletPaused(async () => {
      await syncAll(store, opened, count);
      const check = async () => {
        if (!(await sameAccount(registry, store)))
          return "deleteIdentity" as const;
        if (
          readAllPendingOwnAddressClaims(kv).length ||
          kv
            .keys()
            .some((key) =>
              pendingPaymentPrefixes.some((prefix) => key.startsWith(prefix)),
            ) ||
          (await Effect.runPromise(hasPaymentRisk(store))) ||
          (await hasUnfinishedTransfer(store))
        )
          return "deleteFunds" as const;
        return null;
      };
      const risk = await check();
      if (risk) return risk;
      const addressError = await retireAddress(
        config.npubCash.serverUrl,
        session.secrets.nsec,
      );
      if (addressError) {
        report(addressError);
        return addressError;
      }
      report("Lightning addresses retired");
      marking = true;
      await Effect.runPromise(settings.set("linkyAccountDeleted", "deleted"));
      report("marked");
      await syncAll(store, opened, count);
      const beforeWithdrawal = await check();
      if (beforeWithdrawal) return beforeWithdrawal;
      await withdrawNostr(registry, session.secrets.nsec).catch(() =>
        report("Nostr withdrawal failed"),
      );
      await Effect.runPromise(deleteLinkyRows(store));
      await syncAll(store, opened, count);
      report("delivered");
      await Promise.race([
        forgetPush(session.secrets.nsec),
        sleep(20_000).then(() => {
          throw new Error("Push removal timed out");
        }),
      ]);
      report("push removed");
      const finalRisk = await check();
      if (finalRisk) return finalRisk;
      await signOut(registry);
      return null;
    });
  } catch {
    return marking ? ("deleteRetry" as const) : ("deleteSync" as const);
  } finally {
    resume();
  }
}

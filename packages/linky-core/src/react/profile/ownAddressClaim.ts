import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import { ProfileMetadata } from "@linky-fit/linkstr";
import {
  RegistryContext,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit, Option, Struct } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { loadCachedProfile, saveCachedProfile } from "../../lib/profileCache";
import type { LifecyclePort } from "../../platform/ports";
import {
  ownAddressClaimNudgeAtom,
  pendingOwnAddressClaimAtom,
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
  type PendingOwnAddressClaim,
} from "../../state/contacts/ownAddressClaim";
import {
  claimedOwnLightningAddressAtom,
  myProfileMetadataAtom,
} from "../../state/contacts/profiles";
import { linkshuCommandsAtom } from "../../state/linkshu/commands";
import { platformAtom } from "../../state/platform";
import {
  currentNpubAtom,
  currentNsecAtom,
  currentPubkeyAtom,
} from "../../state/session/session";
import { makeNpubCashAuthHeader } from "../../state/wallet/npubCash";
import { getProfileNip05 } from "../../utils/nostrNip05";
import {
  advanceOwnAddressClaim,
  isInvoiceCertainlyUnpaid,
  isInvoicePaid,
  type OwnAddressClaimStep,
} from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { usePushToast } from "../shell";
import { useLatest } from "../useLatest";
import { useTranslation } from "../useTranslation";
import { useWalletInventory } from "../wallet/useWalletInventory";
import { useUpdateMyProfile } from "./useProfileEditor";

/** One purchase or claim pass of an own address at a time, across tabs. */
export const OWN_ADDRESS_CLAIM_LOCK = {
  key: "linky.ownLightningAddressPurchase",
  ttlMs: 2 * 60_000,
};

const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 5 * 60_000;
const LOCK_BUSY_RETRY_MS = 1_000;

/** Runs `task` so that no app update or restart cuts it short. */
export const holdingWalletWork = async <A>(
  lifecycle: LifecyclePort,
  task: () => Promise<A>,
): Promise<A> => {
  if (lifecycle.acquireWalletWorkGuard === undefined) {
    const work = task();
    lifecycle.deferUpdateWhile(
      work.then(
        () => {},
        () => {},
      ),
    );
    return work;
  }
  const release = await lifecycle.acquireWalletWorkGuard();
  try {
    return await task();
  } finally {
    release();
  }
};

/** The signed identity's pending claim, and storing or forgetting it on the device. */
export const useOwnAddressClaimStore = () => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom) ?? "";
  const registry = React.useContext(RegistryContext);
  const claim = useAtomValue(pendingOwnAddressClaimAtom(npub));
  const remember = React.useCallback(
    (next: PendingOwnAddressClaim | null): boolean => {
      if (!npub) return false;
      const written = writePendingOwnAddressClaim(kv, npub, next);
      if (written) registry.set(pendingOwnAddressClaimAtom(npub), next);
      return written;
    },
    [kv, npub, registry],
  );
  // Another tab may have written it since this page last read it.
  const readStored = React.useCallback(
    () => (npub ? readPendingOwnAddressClaim(kv, npub) : null),
    [kv, npub],
  );
  return { claim: npub ? claim : null, readStored, remember };
};

/** The wallet's melt records for an invoice; null while the wallet is not open or does not answer. */
const useWalletMelts = () => {
  const commands = Option.getOrNull(
    AsyncResult.value(useAtomValue(linkshuCommandsAtom)),
  );
  return React.useCallback(
    async (
      invoice: string,
    ): Promise<ReadonlyArray<{ readonly status: string }> | null> =>
      commands === null
        ? null
        : commands.readCashuMeltOperations(invoice).catch(() => null),
    [commands],
  );
};

const sameInvoice = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Puts a bought address into the newest profile known, by event time,
 * between what relays answer now and the device's copy; false when relays
 * did not answer or the publish failed.
 */
const useEnsureProfileNames = () => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const { fetchProfile, publishProfile } = useLinkstrCommands();
  return React.useCallback(
    async (lightningAddress: string): Promise<boolean> => {
      if (!npub || !pubkey) return false;
      const fetched = await fetchProfile(pubkey);
      if (Exit.isFailure(fetched)) return false;
      const relayed = fetched.value.profile;
      const cached = loadCachedProfile(kv, npub);
      const current =
        relayed && (cached === null || relayed.updatedAt > cached.updatedAt)
          ? relayed.metadata
          : (cached?.metadata ?? null);
      const keep = (metadata: ProfileMetadata) => {
        saveCachedProfile(kv, npub, metadata, nowSeconds());
        setMyProfileMetadata(metadata);
        updateMyProfile({ lnAddress: lightningAddress });
        return true;
      };
      if (current?.lud16?.trim().toLowerCase() === lightningAddress)
        return keep(current);
      const nip05 = getProfileNip05(lightningAddress, current?.nip05);
      const next = new ProfileMetadata({
        ...(current ? Struct.omit(current, ["lud16", "nip05"]) : {}),
        lud16: lightningAddress,
        ...(nip05 ? { nip05 } : {}),
      });
      return Exit.isSuccess(await publishProfile(next)) && keep(next);
    },
    [
      fetchProfile,
      kv,
      npub,
      pubkey,
      publishProfile,
      setMyProfileMetadata,
      updateMyProfile,
    ],
  );
};

/**
 * Drives the identity's pending claim (`advanceOwnAddressClaim`) while
 * `enabled`, which the shell makes it while the app is online in the
 * foreground: a pass whenever the claim changes or is nudged, then again
 * with a backoff from 2 s to 5 min while it stays pending. The outcome is
 * congratulated on, or told as a toast.
 */
export const useOwnLightningAddressClaimDriver = (enabled: boolean) => {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { config, lifecycle } = useAtomValue(platformAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const walletMelts = useWalletMelts();
  const ensureProfileNames = useEnsureProfileNames();
  const setClaimed = useAtomSet(claimedOwnLightningAddressAtom);
  const nudge = useAtomValue(ownAddressClaimNudgeAtom);

  const pass = React.useCallback(async (): Promise<
    OwnAddressClaimStep | "busy" | null
  > => {
    const outcome = await lifecycle.withTabLockIfFree({
      ...OWN_ADDRESS_CLAIM_LOCK,
      fn: async () => {
        const current = readStored();
        if (current === null) return null;
        const step = await advanceOwnAddressClaim(current, {
          makeNip98AuthHeader: (url, method, payload) =>
            makeNpubCashAuthHeader(currentNsec, url, method, payload),
          serverBaseUrl: config.npubCash.serverUrl,
          walletPaid: async (invoice) =>
            isInvoicePaid((await walletMelts(invoice)) ?? []),
          ensureProfileNames,
        });
        // Given up, or moved on in another tab, while this pass waited.
        if (JSON.stringify(readStored()) !== JSON.stringify(current))
          return null;
        reportAppLog({
          tag: "profile.ownAddressClaimResumed",
          summary: `A linky.fit address claim pass: ${step.kind}`,
          payload: { outcome: step.kind, username: current.username },
        });
        if (step.kind !== "keep") {
          remember(null);
          if (step.kind === "done") {
            setClaimed(current.lightningAddress);
            pushToast(t("claimOwnLightningAddressCongratsTitle"));
          } else {
            pushToast(
              t("claimOwnLightningAddressFailedAfterPayment")
                .replace("{address}", current.lightningAddress)
                .replace("{reason}", claimRefusalText(t, step.reason)),
            );
          }
        } else if (JSON.stringify(step.claim) !== JSON.stringify(current)) {
          remember(step.claim);
        }
        return step;
      },
    });
    return outcome === undefined ? "busy" : outcome;
  }, [
    config.npubCash.serverUrl,
    currentNsec,
    ensureProfileNames,
    lifecycle,
    pushToast,
    readStored,
    remember,
    setClaimed,
    t,
    walletMelts,
  ]);
  const latestPass = useLatest(pass);

  React.useEffect(() => {
    if (!enabled || claim === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = FIRST_RETRY_MS;
    const run = async () => {
      const outcome = await latestPass.current().catch(() => "busy" as const);
      if (stopped || outcome === null) return;
      if (outcome === "busy") {
        timer = setTimeout(() => void run(), LOCK_BUSY_RETRY_MS);
      } else if (outcome.kind === "keep") {
        timer = setTimeout(() => void run(), delay);
        delay = Math.min(delay * 2, MAX_RETRY_MS);
      }
    };
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [claim, enabled, latestPass, nudge]);
};

/**
 * Giving up the identity's claim, which the user may do once nothing else
 * would end it: after npub.cash refused it for good, or once its invoice
 * expired and the wallet's current records show it neither paid nor still
 * being paid. `available` follows the wallet as its records change.
 */
export const useOwnAddressClaimGiveUp = () => {
  const { claim, readStored, remember } = useOwnAddressClaimStore();
  const walletMelts = useWalletMelts();
  const inventory = useWalletInventory();
  const opensAtSec = claim === null ? null : giveUpOpensAtSec(claim);
  const opened = opensAtSec !== null && opensAtSec <= nowSeconds();
  const [, rerender] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    if (opensAtSec === null) return;
    const waitMs = (opensAtSec - nowSeconds()) * 1000;
    if (waitMs <= 0) return;
    const timer = setTimeout(rerender, waitMs);
    return () => clearTimeout(timer);
  }, [opensAtSec]);
  const shownUnpaid =
    claim?.phase === "claiming" &&
    inventory.loaded &&
    isInvoiceCertainlyUnpaid(
      inventory.operations.filter(
        (operation) =>
          operation.kind === "melt" &&
          sameInvoice(operation.invoice ?? "", claim.invoice),
      ),
    );
  /** Forgets `confirmed`, the claim the user saw, only while it is the stored one and may still be given up. */
  const giveUp = React.useCallback(
    async (confirmed: PendingOwnAddressClaim) => {
      const isConfirmed = (stored: PendingOwnAddressClaim | null) =>
        stored !== null && JSON.stringify(stored) === JSON.stringify(confirmed);
      const stored = readStored();
      if (
        stored === null ||
        !isConfirmed(stored) ||
        stored.phase !== "claiming"
      )
        return;
      const opensAt = giveUpOpensAtSec(stored);
      if (opensAt === null || opensAt > nowSeconds()) return;
      if (stored.refusal === undefined) {
        const melts = await walletMelts(stored.invoice);
        if (
          melts === null ||
          !isInvoiceCertainlyUnpaid(melts) ||
          !isConfirmed(readStored())
        )
          return;
      }
      reportAppLog({
        tag: "profile.ownAddressClaimGivenUp",
        summary: "User gave up a linky.fit address claim",
        payload: {
          username: stored.username,
          refusal: stored.refusal ?? null,
        },
      });
      remember(null);
    },
    [readStored, remember, walletMelts],
  );
  return {
    available:
      opened &&
      claim?.phase === "claiming" &&
      (claim.refusal !== undefined || shownUnpaid),
    giveUp,
  };
};

/** When the user may give up `claim`: at once after a refusal, once its invoice expired, never once the name is set. */
const giveUpOpensAtSec = (claim: PendingOwnAddressClaim): number | null =>
  claim.phase !== "claiming"
    ? null
    : claim.refusal !== undefined
      ? 0
      : (getPayableLightningInvoice(claim.invoice)?.expiresAtSec ?? 0);

/** A server's reason for refusing a claim, in the user's words where the app has them. */
export const claimRefusalText = (
  t: ReturnType<typeof useTranslation>["t"],
  reason: string,
): string =>
  reason === "This username is already taken"
    ? t("claimOwnLightningAddressTaken")
    : reason === "Username already set"
      ? t("claimOwnLightningAddressAlreadySet")
      : t("claimOwnLightningAddressRefused");

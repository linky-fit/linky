import { ProfileMetadata } from "@linky-fit/linkstr";
import {
  RegistryContext,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit, Struct } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { Translate } from "../../i18n/index";
import { loadCachedProfile, saveCachedProfile } from "../../lib/profileCache";
import type { LifecyclePort } from "../../platform/ports";
import {
  pendingOwnAddressClaimAtom,
  readPendingOwnAddressClaim,
  writePendingOwnAddressClaim,
  type PendingOwnAddressClaim,
} from "../../state/contacts/ownAddressClaim";
import {
  claimedOwnLightningAddressAtom,
  myProfileMetadataAtom,
} from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import { currentNpubAtom, currentNsecAtom } from "../../state/session/session";
import { makeNpubCashAuthHeader } from "../../state/wallet/npubCash";
import { getProfileNip05 } from "../../utils/nostrNip05";
import {
  completeOwnLightningAddressClaim,
  type OwnLightningClaimOutcome,
} from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { usePushToast } from "../shell";
import { useLatest } from "../useLatest";
import { useTranslation } from "../useTranslation";
import { useUpdateMyProfile } from "./useProfileEditor";

/** One purchase or resume of an own address at a time, across tabs. */
export const OWN_ADDRESS_CLAIM_LOCK = {
  key: "linky.ownLightningAddressPurchase",
  ttlMs: 2 * 60_000,
};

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

/** What the user is told when a claim ends without the address. */
export const ownAddressClaimFailureText = (
  t: Translate,
  outcome: Extract<OwnLightningClaimOutcome, { kind: "failed" }>,
  lightningAddress: string,
): string => {
  if (!outcome.paid) return t("claimOwnLightningAddressInvoiceInvalid");
  const reason =
    outcome.message === "This username is already taken"
      ? t("claimOwnLightningAddressTaken")
      : outcome.message === "Username already set"
        ? t("claimOwnLightningAddressAlreadySet")
        : outcome.message;
  return t("claimOwnLightningAddressFailedAfterPayment")
    .replace("{address}", lightningAddress)
    .replace("{reason}", reason);
};

/** Puts a bought address into the published profile and keeps every other field as the watch last saw it. */
const usePublishOwnLightningAddress = () => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const myProfileMetadata = useAtomValue(myProfileMetadataAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const { publishProfile } = useLinkstrCommands();
  return React.useCallback(
    async (lightningAddress: string): Promise<boolean> => {
      if (!npub) return false;
      const prev =
        myProfileMetadata ?? loadCachedProfile(kv, npub)?.metadata ?? null;
      const nip05 = getProfileNip05(lightningAddress, prev?.nip05);
      const next = new ProfileMetadata({
        ...(prev ? Struct.omit(prev, ["lud16", "lud06", "nip05"]) : {}),
        lud16: lightningAddress,
        ...(nip05 ? { nip05 } : {}),
      });
      if (Exit.isFailure(await publishProfile(next))) return false;
      saveCachedProfile(kv, npub, next, nowSeconds());
      setMyProfileMetadata(next);
      updateMyProfile({ lnAddress: lightningAddress });
      return true;
    },
    [
      kv,
      myProfileMetadata,
      npub,
      publishProfile,
      setMyProfileMetadata,
      updateMyProfile,
    ],
  );
};

/**
 * Finishes a claim an earlier purchase left pending, without paying again:
 * when `enabled` turns true, which the shell makes it at start and each time
 * the app is online in the foreground. The address then lands in the
 * profile and is congratulated on; a claim that can never complete is
 * dropped with the reason.
 */
export const useOwnLightningAddressClaimResume = (enabled: boolean) => {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { config, lifecycle } = useAtomValue(platformAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const { readStored, remember } = useOwnAddressClaimStore();
  const publish = usePublishOwnLightningAddress();
  const setClaimed = useAtomSet(claimedOwnLightningAddressAtom);
  const running = React.useRef(false);

  const resume = React.useCallback(async () => {
    const claim = readStored();
    if (claim === null || running.current) return;
    running.current = true;
    try {
      const outcome = await lifecycle.withTabLockIfFree({
        ...OWN_ADDRESS_CLAIM_LOCK,
        fn: async () => {
          // A purchase in another tab may have finished it meanwhile.
          const current = readStored();
          if (current === null) return null;
          return completeOwnLightningAddressClaim({
            claim: current,
            makeNip98AuthHeader: (url, method, payload) =>
              makeNpubCashAuthHeader(currentNsec, url, method, payload),
            saveClaimedLightningAddress: publish,
            serverBaseUrl: config.npubCash.serverUrl,
          });
        },
      });
      if (outcome === undefined || outcome === null) return;
      remember(outcome.kind === "pending" ? outcome.claim : null);
      reportAppLog({
        tag: "profile.ownAddressClaimResumed",
        summary: `A pending linky.fit address claim resumed: ${outcome.kind}`,
        payload: { outcome: outcome.kind, username: claim.username },
      });
      if (outcome.kind === "claimed") {
        setClaimed(claim.lightningAddress);
        pushToast(t("claimOwnLightningAddressCongratsTitle"));
      } else if (outcome.kind === "failed") {
        pushToast(
          ownAddressClaimFailureText(t, outcome, claim.lightningAddress),
        );
      }
    } finally {
      running.current = false;
    }
  }, [
    config.npubCash.serverUrl,
    currentNsec,
    lifecycle,
    publish,
    pushToast,
    readStored,
    remember,
    setClaimed,
    t,
  ]);

  // Only `enabled` turning true starts a pass, not a newer profile or translation.
  const latestResume = useLatest(resume);
  React.useEffect(() => {
    if (enabled) void latestResume.current();
  }, [enabled, latestResume]);
};

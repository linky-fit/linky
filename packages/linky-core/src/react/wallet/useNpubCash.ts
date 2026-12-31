import type { ReviewToken } from "../../state/wallet/mintTrust";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { useLatest } from "../useLatest";
import type { PushToastOptions } from "../../state/shell/toasts";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { normalizeMintUrl } from "../../utils/mint";
import { useOwnedLightningAddresses } from "../profile/useOwnedLightningAddresses";
import type { PaidOverlayDetails } from "../../lib/paidOverlay";
import { touchReceivingMint } from "../../lib/receivingMint";
import {
  npubCashCommandsAtom,
  npubCashSyncedMintAtom,
  updateNpubCashMint,
  type NpubCashClaimEvents,
} from "../../state/wallet/npubCash";
import { openNpubCashPush } from "../../state/wallet/npubCashPush";
import type { LocalMintInfoRow } from "../../types/appTypes";

const CLAIM_POLL_MS = 30_000;
const TOPUP_CLAIM_POLL_MS = 5_000;

export interface UseNpubCashParams {
  reviewToken?: (payment: ReviewToken) => boolean;
  copyText: (value: string) => Promise<void>;
  currentNpub: string | null;
  currentNsec: string | null;
  defaultMintUrl: string | null;
  formatDisplayedAmountParts: (amountSat: number) => DisplayAmountParts;
  isMintDeleted: (mintUrl: string) => boolean;
  maybeShowPwaNotification: (
    title: string,
    body: string,
    tag?: string,
  ) => Promise<void>;
  mintInfoByUrl: ReadonlyMap<string, LocalMintInfoRow>;
  /** Off until the Nostr bootstrap finished; npub.cash is network catch-up. */
  networkEnabled: boolean;
  /** Off while the default mint and the owned addresses must not reach npub.cash yet; defaults to on. */
  profileNetworkEnabled?: boolean;
  pushToast: (message: string, options?: PushToastOptions) => void;
  refreshMintInfo: (mintUrl: string) => Promise<void> | void;
  rememberCashuTokenKnown: (...tokens: readonly string[]) => void;
  routeKind: string;
  /** Linky's npubcash-server, behind the identity's `<npub>@linky.fit` address. */
  serverUrl: string;
  setOwnedProfileLightningAddresses: (addresses: string[]) => void;
  setOwnedProfileLightningAddressesLoading: (loading: boolean) => void;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  showPaidOverlay: (title?: string, details?: PaidOverlayDetails) => void;
  t: Translate;
  touchMintInfo: (mintUrl: string, nowSec: number) => void;
}

/**
 * The hosted npub.cash integration: the default mint kept there, the
 * lightning addresses it owns for the user, and the payments to them,
 * claimed on launch, when the server says one was paid, every 30 s and every
 * 5 s while a topup invoice shows.
 */
export const useNpubCash = ({
  copyText,
  reviewToken,
  currentNpub,
  currentNsec,
  defaultMintUrl,
  formatDisplayedAmountParts,
  isMintDeleted,
  maybeShowPwaNotification,
  mintInfoByUrl,
  networkEnabled,
  profileNetworkEnabled = true,
  pushToast,
  refreshMintInfo,
  rememberCashuTokenKnown,
  routeKind,
  serverUrl,
  setOwnedProfileLightningAddresses,
  setOwnedProfileLightningAddressesLoading,
  setStatus,
  showPaidOverlay,
  t,
  touchMintInfo,
}: UseNpubCashParams) => {
  const commands = Option.getOrNull(
    AsyncResult.value(useAtomValue(npubCashCommandsAtom)),
  );
  const registry = React.useContext(RegistryContext);

  // A choice made on another device reaches npub.cash from here.
  React.useEffect(() => {
    if (!profileNetworkEnabled || !currentNsec) return;
    const cleaned = normalizeMintUrl(defaultMintUrl);
    if (!cleaned) return;
    if (registry.get(npubCashSyncedMintAtom) === cleaned) return;
    registry.set(npubCashSyncedMintAtom, cleaned);
    void updateNpubCashMint({
      currentNpub,
      currentNsec,
      mint: cleaned,
      serverUrl,
    }).catch(() => {
      registry.set(npubCashSyncedMintAtom, null);
    });
  }, [
    currentNpub,
    currentNsec,
    defaultMintUrl,
    profileNetworkEnabled,
    registry,
    serverUrl,
  ]);

  useOwnedLightningAddresses({
    currentNpub,
    currentNsec,
    enabled: profileNetworkEnabled,
    serverUrl,
    setOwnedProfileLightningAddresses,
    setOwnedProfileLightningAddressesLoading,
  });

  const claimEvents = React.useMemo<NpubCashClaimEvents>(
    () => ({
      onReceived: ({ amount, knownTokens, mint, receipt }) => {
        rememberCashuTokenKnown(...knownTokens);
        touchReceivingMint(mint, {
          isMintDeleted,
          mintInfoByUrl,
          refreshMintInfo,
          touchMintInfo,
        });
        const display = amount > 0 ? formatDisplayedAmountParts(amount) : null;
        if (
          !(receipt && reviewToken?.(receipt)) &&
          routeKind !== "topupInvoice"
        ) {
          showPaidOverlay(
            display === null
              ? t("cashuAccepted")
              : t("paidReceived")
                  .replace(
                    "{amount}",
                    `${display.approxPrefix}${display.amountText}`,
                  )
                  .replace("{unit}", display.unitLabel),
            { direction: "in", amountSat: amount > 0 ? amount : null },
          );
        }
        void maybeShowPwaNotification(
          t("mints"),
          display === null
            ? t("cashuAccepted")
            : `${display.approxPrefix}${display.amountText} ${display.unitLabel}`,
          "cashu_claim",
        );
      },
      onReceiveFailed: (error) => setStatus(t(error.key)),
      onUnsaved: (token) =>
        pushToast(t("npubCashClaimUnsaved"), {
          actions: [{ label: t("copy"), onClick: () => void copyText(token) }],
        }),
    }),
    [
      copyText,
      reviewToken,
      formatDisplayedAmountParts,
      isMintDeleted,
      maybeShowPwaNotification,
      mintInfoByUrl,
      pushToast,
      refreshMintInfo,
      rememberCashuTokenKnown,
      routeKind,
      setStatus,
      showPaidOverlay,
      t,
      touchMintInfo,
    ],
  );

  const claimNpubCashOnce = React.useCallback(
    async (pushed = false) => {
      if (!networkEnabled || commands === null) return false;
      return commands.claim(
        { fast: routeKind === "topupInvoice", pushed },
        claimEvents,
      );
    },
    [claimEvents, commands, networkEnabled, routeKind],
  );
  const claimLatestRef = useLatest(claimNpubCashOnce);

  React.useEffect(() => {
    if (!networkEnabled) return;
    if (!currentNpub || !currentNsec) return;
    void claimLatestRef.current();
    const push = openNpubCashPush({
      nsec: currentNsec,
      serverUrl,
      sweep: () => claimLatestRef.current(true),
    });
    const intervalId = setInterval(() => {
      void claimLatestRef.current();
      push.keepAlive();
    }, CLAIM_POLL_MS);
    return () => {
      clearInterval(intervalId);
      push.close();
    };
  }, [claimLatestRef, currentNpub, currentNsec, networkEnabled, serverUrl]);

  React.useEffect(() => {
    // Poll faster while the topup invoice shows, to see it paid quickly.
    if (!networkEnabled || routeKind !== "topupInvoice") return;
    void claimLatestRef.current();
    const intervalId = setInterval(
      () => void claimLatestRef.current(),
      TOPUP_CLAIM_POLL_MS,
    );
    return () => clearInterval(intervalId);
  }, [claimLatestRef, networkEnabled, routeKind]);
};

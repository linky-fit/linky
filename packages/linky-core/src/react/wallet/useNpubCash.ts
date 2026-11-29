import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { useLatest } from "../useLatest";
import type { PushToastOptions } from "../../state/shell/toasts";
import type { Translate } from "../../i18n/index";
import type { DisplayAmountParts } from "../../utils/displayAmounts";
import { normalizeMintUrl } from "../../utils/mint";
import { parseNpubCashProfileInfo } from "../../utils/npubCashInfo";
import { useOwnedLightningAddresses } from "../profile/useOwnedLightningAddresses";
import type { PaidOverlayDetails } from "../../lib/paidOverlay";
import { touchReceivingMint } from "../../lib/receivingMint";
import type { DefaultMintChoice } from "../../state/wallet/defaultMint";
import {
  fetchNpubCashInfo,
  npubCashCommandsAtom,
  npubCashSyncedMintAtom,
  updateNpubCashMint,
  type NpubCashClaimEvents,
} from "../../state/wallet/npubCash";
import type { LocalMintInfoRow } from "../../types/appTypes";

const INFO_REFRESH_MS = 10 * 60_000;
const CLAIM_POLL_MS = 30_000;
const TOPUP_CLAIM_POLL_MS = 5_000;

export interface UseNpubCashParams {
  copyText: (value: string) => Promise<void>;
  currentNpub: string | null;
  currentNsec: string | null;
  defaultMintChoice: DefaultMintChoice;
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
  npubCashInfoInFlightRef: React.RefObject<boolean>;
  npubCashInfoLoadedAtMsRef: React.RefObject<number>;
  npubCashInfoLoadedForNpubRef: React.RefObject<string | null>;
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
  suggestDefaultMint: (mint: string) => void;
  t: Translate;
  touchMintInfo: (mintUrl: string, nowSec: number) => void;
}

/**
 * The hosted npub.cash integration: the default mint kept there, the
 * lightning addresses it owns for the user, and the payments to them,
 * claimed on launch, every 30 s and every 5 s while a topup invoice shows.
 */
export const useNpubCash = ({
  copyText,
  currentNpub,
  currentNsec,
  defaultMintChoice,
  formatDisplayedAmountParts,
  isMintDeleted,
  maybeShowPwaNotification,
  mintInfoByUrl,
  networkEnabled,
  npubCashInfoInFlightRef,
  npubCashInfoLoadedAtMsRef,
  npubCashInfoLoadedForNpubRef,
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
  suggestDefaultMint,
  t,
  touchMintInfo,
}: UseNpubCashParams) => {
  const commands = Option.getOrNull(
    AsyncResult.value(useAtomValue(npubCashCommandsAtom)),
  );
  const registry = React.useContext(RegistryContext);

  // A choice made on another device reaches npub.cash from here.
  React.useEffect(() => {
    if (!profileNetworkEnabled) return;
    const cleaned = normalizeMintUrl(defaultMintChoice.mint ?? "");
    if (!cleaned || !defaultMintChoice.chosen) return;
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
    defaultMintChoice,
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
      onReceived: ({ amount, knownTokens, mint }) => {
        rememberCashuTokenKnown(...knownTokens);
        touchReceivingMint(mint, {
          isMintDeleted,
          mintInfoByUrl,
          refreshMintInfo,
          touchMintInfo,
        });
        const display = amount > 0 ? formatDisplayedAmountParts(amount) : null;
        if (routeKind !== "topupInvoice") {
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
      onReceiveFailed: (detail) =>
        setStatus(`${t("cashuAcceptFailed")}: ${detail}`),
      onUnsaved: (token) =>
        pushToast(t("npubCashClaimUnsaved"), {
          actions: [{ label: t("copy"), onClick: () => void copyText(token) }],
        }),
    }),
    [
      copyText,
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

  const claimNpubCashOnce = React.useCallback(async () => {
    if (!networkEnabled || commands === null) return;
    await commands.claim({ fast: routeKind === "topupInvoice" }, claimEvents);
  }, [claimEvents, commands, networkEnabled, routeKind]);
  const claimLatestRef = useLatest(claimNpubCashOnce);

  React.useEffect(() => {
    if (!networkEnabled) return;
    if (!currentNpub || !currentNsec) return;
    const controller = new AbortController();

    const loadInfo = async () => {
      if (npubCashInfoInFlightRef.current) return;
      if (
        npubCashInfoLoadedForNpubRef.current === currentNpub &&
        Date.now() - npubCashInfoLoadedAtMsRef.current < INFO_REFRESH_MS
      )
        return;
      npubCashInfoInFlightRef.current = true;
      try {
        const info = await fetchNpubCashInfo(
          serverUrl,
          currentNsec,
          controller.signal,
        );
        if (info === null || controller.signal.aborted) return;
        const { mintUrl } = parseNpubCashProfileInfo(info);
        if (mintUrl) suggestDefaultMint(mintUrl);
        npubCashInfoLoadedForNpubRef.current = currentNpub;
        npubCashInfoLoadedAtMsRef.current = Date.now();
      } catch {
        // Unreachable npub.cash keeps the stored default mint.
      } finally {
        npubCashInfoInFlightRef.current = false;
      }
    };

    void loadInfo();
    void claimLatestRef.current();
    const intervalId = setInterval(
      () => void claimLatestRef.current(),
      CLAIM_POLL_MS,
    );
    return () => {
      controller.abort();
      clearInterval(intervalId);
    };
  }, [
    claimLatestRef,
    currentNpub,
    currentNsec,
    networkEnabled,
    npubCashInfoInFlightRef,
    npubCashInfoLoadedAtMsRef,
    npubCashInfoLoadedForNpubRef,
    serverUrl,
    suggestDefaultMint,
  ]);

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

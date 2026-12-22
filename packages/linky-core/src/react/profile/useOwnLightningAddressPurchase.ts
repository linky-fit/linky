import type { MintUrl } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { isFeatureEnabled } from "../../platform/features";
import { platformAtom } from "../../state/platform";
import { currentNsecAtom } from "../../state/session/session";
import { makeNpubCashAuthHeader } from "../../state/wallet/npubCash";
import { walletCommandsAtom } from "../../state/wallet/walletCommands";
import {
  getOwnLightningAddressInputCandidate,
  OWN_LIGHTNING_ADDRESS_DOMAIN,
  purchaseOwnLightningAddressClaim,
  requestOwnLightningAddressClaimPreview,
  type OwnLightningAddressInputCandidate,
  type OwnLightningClaimAvailableResult,
} from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import type { I18nKey } from "../../i18n/index";
import { useDisplayAmounts } from "../displayAmounts";
import { useLatest } from "../useLatest";
import { useTranslation } from "../useTranslation";
import { useWalletBalance } from "../wallet/useWalletInventory";
import {
  holdingWalletWork,
  OWN_ADDRESS_CLAIM_LOCK,
  useOwnAddressClaimStore,
} from "./ownAddressClaim";

const PREVIEW_DELAY_MS = 1_000;
const REFUSAL_MESSAGES = {
  checkFailed: "claimOwnLightningAddressCheckFailed",
  alreadySet: "claimOwnLightningAddressAlreadySet",
  invoice: "claimOwnLightningAddressInvoiceInvalid",
  balance: "payInsufficient",
  storage: "payFailed",
} as const satisfies Record<string, I18nKey>;
const OWN_ADDRESS_SUFFIX = `@${OWN_LIGHTNING_ADDRESS_DOMAIN}`;

export interface UseOwnLightningAddressPurchaseParams {
  readonly isProfileEditing: boolean;
  readonly profileEditLnAddress: string;
  readonly setProfileEditLnAddress: (value: string) => void;
  readonly unregisteredOwnLightningAddress: OwnLightningAddressInputCandidate | null;
}

/**
 * Buying a linky.fit lightning address at npub.cash from the profile editor:
 * own-address mode puts the username into the field, a second after typing
 * stops npub.cash says whether it is for sale and at what price, and the
 * purchase pays that invoice from the wallet, claims the username with the
 * payment token and saves the address into the profile. One purchase runs at
 * a time across tabs, under the wallet-work guard.
 */
export const useOwnLightningAddressPurchase = ({
  isProfileEditing,
  profileEditLnAddress,
  setProfileEditLnAddress,
  unregisteredOwnLightningAddress,
}: UseOwnLightningAddressPurchaseParams) => {
  const { t } = useTranslation();
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  const { config, lifecycle } = useAtomValue(platformAtom);
  const serverBaseUrl = config.npubCash.serverUrl;
  const currentNsec = useAtomValue(currentNsecAtom);
  const walletCommands = useAtomValue(walletCommandsAtom);
  const [sourceMint, setSourceMint] = React.useState<MintUrl>();
  const { mintBalances, cashuBalanceAfterMelt, cashuIsBusy } =
    useWalletBalance();
  const availableBalanceSat = sourceMint
    ? (mintBalances.find((entry) => entry.mint === sourceMint)?.amount ?? 0)
    : cashuBalanceAfterMelt;

  const [error, setError] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [preview, setPreview] =
    React.useState<OwnLightningClaimAvailableResult | null>(null);
  const [ownAddressMode, setOwnAddressMode] = React.useState(false);
  const previewSeqRef = React.useRef(0);
  const claimStore = useOwnAddressClaimStore();
  // Set before the first await, so a second tap in the same frame finds it.
  const purchasingRef = React.useRef(false);

  const makeNip98AuthHeader = React.useCallback(
    (url: string, method: string, payload?: Record<string, string>) =>
      makeNpubCashAuthHeader(currentNsec, url, method, payload),
    [currentNsec],
  );

  const ownAddressUsername = profileEditLnAddress
    .toLowerCase()
    .endsWith(OWN_ADDRESS_SUFFIX)
    ? profileEditLnAddress.slice(0, -OWN_ADDRESS_SUFFIX.length)
    : profileEditLnAddress;
  // The default npub@linky.fit address parses as a candidate too, but with an invalid username.
  const ownAddressCandidate =
    getOwnLightningAddressInputCandidate(profileEditLnAddress);
  const isOwnAddressDraft =
    ownAddressCandidate !== null &&
    ownAddressCandidate.issue !== "invalid_format";

  const startOwnAddress = React.useCallback(() => {
    setOwnAddressMode(true);
    setProfileEditLnAddress(isOwnAddressDraft ? ownAddressUsername : "");
  }, [isOwnAddressDraft, ownAddressUsername, setProfileEditLnAddress]);

  const changeLnAddress = React.useCallback(
    (text: string) => {
      // Typing a domain leaves own-address mode, so any provider stays reachable.
      if (text.includes("@")) setOwnAddressMode(false);
      setProfileEditLnAddress(text);
    },
    [setProfileEditLnAddress],
  );

  const restoreLnAddress = React.useCallback(
    (address: string) => {
      setOwnAddressMode(false);
      setProfileEditLnAddress(address);
    },
    [setProfileEditLnAddress],
  );

  const purchaseEnabled = isFeatureEnabled("purchaseLightningAddress");
  const canCheck =
    purchaseEnabled &&
    isProfileEditing &&
    unregisteredOwnLightningAddress !== null &&
    !unregisteredOwnLightningAddress.issue;
  const username = unregisteredOwnLightningAddress?.username ?? null;

  React.useEffect(() => {
    const seq = previewSeqRef.current + 1;
    previewSeqRef.current = seq;
    setError(null);
    setPreview(null);
    setSourceMint(undefined);
    setChecking(false);
    if (!canCheck || username === null) return;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      setChecking(true);
      void requestOwnLightningAddressClaimPreview({
        makeNip98AuthHeader,
        serverBaseUrl,
        signal: controller.signal,
        username,
      })
        .then((result) => {
          if (seq !== previewSeqRef.current) return;
          switch (result.kind) {
            case "available":
              setPreview(result);
              return;
            case "taken":
              setError(t("claimOwnLightningAddressTaken"));
              return;
            case "already_set":
              setError(t("claimOwnLightningAddressAlreadySet"));
              return;
            case "error":
              setError(result.message);
              return;
            case "invalid":
              return;
          }
        })
        .finally(() => {
          if (seq === previewSeqRef.current) setChecking(false);
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      controller.abort();
      clearTimeout(timeoutId);
    };
  }, [canCheck, makeNip98AuthHeader, serverBaseUrl, t, username]);

  const quotedAmountSat = preview?.invoice.amountSat ?? null;
  const insufficientBalance =
    quotedAmountSat !== null &&
    Number.isFinite(quotedAmountSat) &&
    quotedAmountSat > availableBalanceSat;
  const offered = preview !== null && preview.username === username;
  // Read inside the locks: the draft may change while a purchase waits for them.
  const latestOffer = useLatest({ preview, username, sourceMint });
  // A purchase outliving the editor pays nothing.
  const editorOpen = React.useRef(false);
  React.useEffect(() => {
    editorOpen.current = true;
    return () => {
      editorOpen.current = false;
    };
  }, []);

  const purchaseLabel = (() => {
    if (quotedAmountSat === null) return t("claimOwnLightningAddressPurchase");
    const amount = formatDisplayedAmountParts(quotedAmountSat);
    return t("claimOwnLightningAddressPurchaseFor").replace(
      "{amount}",
      `${amount.approxPrefix}${amount.amountText} ${amount.unitLabel}`,
    );
  })();

  const runPurchase = async (claim: OwnLightningClaimAvailableResult) => {
    const commands = walletCommands?.read();
    if (commands === undefined) return;
    const result = await lifecycle.withTabLockIfFree({
      ...OWN_ADDRESS_CLAIM_LOCK,
      fn: () =>
        holdingWalletWork(lifecycle, async () => {
          // Another purchase, here or in another tab, may have left a claim while this one waited.
          if (claimStore.readStored() !== null) return null;
          const isStillOffered = () =>
            editorOpen.current &&
            latestOffer.current.preview === claim &&
            latestOffer.current.sourceMint === sourceMint &&
            latestOffer.current.username === claim.username;
          if (!isStillOffered()) return null;
          return purchaseOwnLightningAddressClaim({
            availableBalanceSat,
            isStillOffered,
            makeNip98AuthHeader,
            payLightningInvoiceWithCashu: (invoice) =>
              sourceMint
                ? commands.payLightningInvoiceWithCashu(
                    invoice,
                    undefined,
                    sourceMint,
                  )
                : commands.payLightningInvoiceWithCashu(invoice),
            preview: claim,
            rememberClaim: claimStore.remember,
            serverBaseUrl,
          });
        }),
    });
    if (result?.kind !== "refused") return;
    setError(t(REFUSAL_MESSAGES[result.reason]));
  };

  const purchase = async () => {
    if (
      !purchaseEnabled ||
      preview === null ||
      !offered ||
      claimStore.claim !== null
    )
      return;
    if (cashuIsBusy || purchasingRef.current) return;
    if (insufficientBalance) {
      setError(t("payInsufficient"));
      return;
    }
    if (preview.invoice.expiresAtSec <= nowSeconds()) {
      setError(t("claimOwnLightningAddressInvoiceInvalid"));
      return;
    }
    purchasingRef.current = true;
    setError(null);
    setConfirming(true);
    try {
      await runPurchase(preview);
    } catch (failure) {
      setError(getUnknownErrorMessage(failure, t("payFailed")));
    } finally {
      purchasingRef.current = false;
      setConfirming(false);
    }
  };

  return {
    changeLnAddress,
    checking,
    confirming,
    error,
    insufficientBalance,
    isOwnAddressDraft,
    offered,
    ownAddressMode,
    ownAddressSuffix: OWN_ADDRESS_SUFFIX,
    ownAddressUsername,
    purchase,
    purchaseEnabled,
    sourceMint,
    setSourceMint,
    /** A claim paid for and not yet in the profile; no other purchase starts meanwhile. */
    purchaseDisabled:
      claimStore.claim !== null ||
      !offered ||
      cashuIsBusy ||
      insufficientBalance ||
      checking ||
      walletCommands === null,
    purchaseLabel,
    restoreLnAddress,
    startOwnAddress,
  };
};

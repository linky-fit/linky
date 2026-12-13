import {
  mintMoveCovers,
  type MintMovePlan,
  type MintUrl,
  type WalletBalances,
} from "@linky-fit/linkshu";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { drainLegacyAcceptedCashuToken } from "@linky-fit/linky-core/lib/legacyAcceptedTokenDrain";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  getLnurlPayAmountRangeError,
  useLnurlPayPreview,
} from "@linky-fit/linky-core/react/wallet/useLnurlPayPreview";
import {
  useMoveMintFunds,
  type ConfirmedMintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import type { SaveCashuDestination } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import type { ScanDestination } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  useWalletTokens as useCoreWalletTokens,
  type WalletTokensNavigation,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import * as Bank from "@linky-fit/linky-core/state/wallet/bankPayment";
import * as CPay from "@linky-fit/linky-core/state/wallet/contactPay";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { planDefaultMintMove } from "@linky-fit/linky-core/state/wallet/moveFunds";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { Atom } from "effect/reactivity";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { openTab, useNavigate, useTabsAtBottom } from "../navigation/navigate";
import { useLinkshuCommands } from "./useLinkshuCommands";

export const parsePositiveSat = (raw: string): number => {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const useLoadedBalance = () => {
  const b = useWalletBalance(useAtomValue(platformAtom).config.mainMintUrl);
  return useWalletInventory().loaded ? b : null;
};

export const useWalletCommands = () => {
  const cmds = useAtomValue(walletCommandsAtom);
  return cmds && cmds.read;
};

export const useHeldWhile = <A>(value: A, held: boolean): A => {
  const [shown, setShown] = useState(value);
  if (!held && shown !== value) setShown(value);
  return held ? shown : value;
};

export const useSingleFlight = <A = void>(
  action: (arg: A) => Promise<void>,
) => {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (arg: A): Promise<void> => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        await action(arg);
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [action],
  );
  return { busy, run };
};

export const topupInvoiceRequestAtom = Atom.keepAlive(
  Atom.make<number | null>(null),
);

export const useForgetTopupInvoiceRequestOffRoute = (routeKind: string) => {
  const setReq = useAtomSet(topupInvoiceRequestAtom);
  useEffect(() => {
    if (routeKind !== "topupInvoice") setReq(null);
  }, [routeKind, setReq]);
};

// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
export const useLegacyAcceptedTokenDrain = (): void => {
  const { kv } = useAtomValue(platformAtom);
  const receive = useLinkshuCommands()?.receiveCashuToken ?? null;
  useEffect(() => {
    if (receive !== null) void drainLegacyAcceptedCashuToken(kv, receive);
  }, [kv, receive]);
};

export const useLnurlTargetPreview = (
  target: string,
  amountSat: number,
  setAmount: Dispatch<SetStateAction<string>>,
) => {
  const { t } = useTranslation();
  const lnurl = useLnurlPayPreview(
    target,
    useAtomValue(platformAtom).config.lnurlProxyOrigin,
  );
  useEffect(() => {
    if (lnurl.fixedAmountSat === null) return;
    const next = String(lnurl.fixedAmountSat);
    setAmount((cur) => (cur === next ? cur : next));
  }, [lnurl.fixedAmountSat, setAmount]);
  const rangeError = target
    ? getLnurlPayAmountRangeError(lnurl.preview, amountSat || Number.NaN, t)
    : null;
  return {
    ...lnurl,
    rangeError,
    commentAllowed: target ? (lnurl.preview?.commentAllowed ?? 0) : 0,
    blocked:
      Boolean(target) &&
      (lnurl.loading || lnurl.error !== null || rangeError !== null),
  };
};

export interface MintMoveOffer {
  readonly move: ConfirmedMintMove;
  readonly paymentSat?: number;
}

export const mintMoveOfferAtom = Atom.keepAlive(
  Atom.make<MintMoveOffer | null>(null),
);

const moveOf = (p: MintMovePlan): ConfirmedMintMove => ({
  sourceMint: p.fromMint,
  targetMint: p.toMint,
  sourceBalance: p.sourceBalance,
  maxFromSource: p.sourceBalance,
  targetBalance: p.targetBalance,
});

const useMoveCtx = () => ({
  mainMintUrl: useAtomValue(platformAtom).config.mainMintUrl,
  defaultMint: useAtomValue(defaultMintAtom),
  setOffer: useAtomSet(mintMoveOfferAtom),
  setStatus: useSetStatus(),
  t: useTranslation().t,
});

export const useMintMoveOffer = () => {
  const { mainMintUrl, defaultMint, setOffer, setStatus, t } = useMoveCtx();
  const { balances } = useWalletInventory();
  return useCallback(
    (payment?: {
      readonly fromMint: MintUrl;
      readonly toMint: MintUrl;
      readonly amountSat: number;
    }) => {
      const plan = planDefaultMintMove(
        balances.perMint,
        defaultMint,
        mainMintUrl,
      );
      if (plan === null) return setStatus(t("cashuMeltToMainMintUnavailable"));
      if (
        payment !== undefined &&
        (payment.fromMint !== plan.fromMint || payment.toMint !== plan.toMint)
      )
        return setStatus(t("payInsufficient"));
      setOffer({
        move: moveOf(plan),
        ...(payment === undefined ? {} : { paymentSat: payment.amountSat }),
      });
    },
    [balances.perMint, defaultMint, mainMintUrl, setOffer, setStatus, t],
  );
};

export const useReplanMintMoveOffer = () => {
  const { mainMintUrl, defaultMint, setOffer, setStatus, t } = useMoveCtx();
  const { priceMintMove } = useMoveMintFunds({ exactEstimates: true });
  return useCallback(
    async (balances: WalletBalances, paymentSat: number | undefined) => {
      const close = (msg: string) => {
        setOffer(null);
        setStatus(msg);
      };
      if (paymentSat !== undefined && paymentSat <= balances.spendable)
        return close(t("mintMoveNoLongerNeeded"));
      const plan = planDefaultMintMove(
        balances.perMint,
        defaultMint,
        mainMintUrl,
      );
      if (
        plan === null ||
        (paymentSat !== undefined &&
          !mintMoveCovers({
            plan,
            amount: paymentSat,
            spendable: balances.spendable,
          }))
      )
        return close(
          t(
            paymentSat === undefined
              ? "cashuMeltToMainMintUnavailable"
              : "payInsufficient",
          ),
        );
      const offer: MintMoveOffer = {
        move: moveOf(plan),
        ...(paymentSat === undefined ? {} : { paymentSat }),
      };
      const priced = await priceMintMove({
        sourceMint: offer.move.sourceMint,
        targetMint: offer.move.targetMint,
      });
      if (
        priced._tag === "Estimated" &&
        (paymentSat === undefined ||
          (offer.move.targetBalance ?? 0) + priced.estimate.amount >=
            paymentSat)
      )
        return setOffer(offer);
      close(
        priced._tag === "Failed"
          ? `${t("mintMoveEstimateFailed")}: ${priced.detail}`
          : priced._tag === "Unavailable"
            ? t("mintMoveUnavailable")
            : t("payInsufficient"),
      );
    },
    [defaultMint, mainMintUrl, priceMintMove, setOffer, setStatus, t],
  );
};

export const useCanRestoreTokens = (): boolean =>
  (sessionSecrets(useAtomValue(sessionAtom))?.slip39Seed ?? "").trim() !== "";

export const useWalletTokens = () => {
  const { mainMintUrl } = useAtomValue(platformAtom).config;
  const { replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const nav = useMemo<WalletTokensNavigation>(
    () => ({
      leaveToWallet: () => openTab("wallet", tabsAtBottom),
      openToken: (id) =>
        replace(
          id === null ? { kind: "cashuTokens" } : { kind: "cashuToken", id },
        ),
      openContacts: () => openTab("contacts", tabsAtBottom),
    }),
    [replace, tabsAtBottom],
  );
  return useCoreWalletTokens(nav, mainMintUrl);
};

export const useWalletNavigation = () => {
  const { openTab, push, replace } = useNavigate();
  const setLnAddr = useAtomSet(CPay.lnAddressPayTargetAtom);
  const setLnDraft = useAtomSet(CPay.lnAddressPayAtom);
  const setLnInv = useAtomSet(CPay.lnInvoicePayTargetAtom);
  const setBankPayload = useAtomSet(Bank.bankPaymentPayloadAtom);
  const setBankEdits = useAtomSet(Bank.bankPaymentEditsAtom);
  const setOnchain = useAtomSet(onchainSendPrefillAtom);
  const setRecurring = useAtomSet(recurringPaymentPrefillAtom);
  return useMemo(() => {
    const leaveToWallet = () => openTab("wallet");
    return {
      leaveToWallet,
      afterTokenSaved: (dest: SaveCashuDestination) =>
        dest === "wallet" ? leaveToWallet() : replace({ kind: "cashuTokens" }),
      openScanned: (d: ScanDestination) => {
        if (d.route === "lnAddressPay") {
          setLnDraft({ amount: "", note: "", contactId: null });
          setLnAddr(d.lnAddress);
          return push({ kind: "lnAddressPay" });
        }
        if (d.route === "lnInvoicePay") {
          setLnInv(d.invoice);
          return push({ kind: "lnInvoicePay" });
        }
        if (d.route === "contact") return push({ kind: "contact", id: d.id });
        if (d.route === "profile") return openTab("profile");
        if (d.route === "bankPayment") {
          setBankEdits(null);
          setBankPayload(d.spdPayload);
          return push({ kind: "bankPayment" });
        }
        if (d.route === "onchainSend") {
          setOnchain({
            payoutAddress: d.payoutAddress,
            amount: d.amount ?? null,
          });
          return push({ kind: "onchainSend" });
        }
        setRecurring({ contactId: d.contactId, amountSat: d.amountSat });
        push({ kind: "recurringPaymentNew" });
      },
    };
  }, [
    openTab,
    push,
    replace,
    setBankEdits,
    setBankPayload,
    setLnAddr,
    setLnDraft,
    setLnInv,
    setOnchain,
    setRecurring,
  ]);
};

import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useReducer, useRef } from "react";
import type { I18nKey } from "../../i18n/index";
import { platformAtom } from "../../state/platform";
import { currentNsecAtom } from "../../state/session/session";
import { makeNpubCashAuthHeader as npubAuth } from "../../state/wallet/npubCash";
import { walletCommandsAtom } from "../../state/wallet/walletCommands";
import * as uc from "../../utils/npubCashUsernameClaim";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { useDisplayAmounts } from "../displayAmounts";
import { useLatest } from "../useLatest";
import { useTranslation } from "../useTranslation";
import { useWalletBalance } from "../wallet/useWalletInventory";
import * as oac from "./ownAddressClaim";

const MSG = {
  checkFailed: "claimOwnLightningAddressCheckFailed",
  alreadySet: "claimOwnLightningAddressAlreadySet",
  already_set: "claimOwnLightningAddressAlreadySet",
  taken: "claimOwnLightningAddressTaken",
  invoice: "claimOwnLightningAddressInvoiceInvalid",
  balance: "payInsufficient",
  storage: "payFailed",
} as const satisfies Record<string, I18nKey>;
const SUFFIX = `@${uc.OWN_LIGHTNING_ADDRESS_DOMAIN}`;
type St = {
  error: string | null;
  checking: boolean;
  confirming: boolean;
  preview: uc.OwnLightningClaimAvailableResult | null;
  ownAddressMode: boolean;
};
export const useOwnLightningAddressPurchase = (p: {
  readonly isProfileEditing: boolean;
  readonly profileEditLnAddress: string;
  readonly setProfileEditLnAddress: (value: string) => void;
  readonly unregisteredOwnLightningAddress: uc.OwnLightningAddressInputCandidate | null;
}) => {
  const { t } = useTranslation();
  const { formatDisplayedAmountParts: fmt } = useDisplayAmounts();
  const { config: cfg, lifecycle: lc } = useAtomValue(platformAtom);
  const url = cfg.npubCash.serverUrl;
  const nsec = useAtomValue(currentNsecAtom);
  const cmdsAtom = useAtomValue(walletCommandsAtom);
  const bal = useWalletBalance(cfg.mainMintUrl);
  const avail = Math.max(bal.cashuBalance, bal.cashuBalanceAfterMelt);
  const claimStore = oac.useOwnAddressClaimStore();
  const [st, patch] = useReducer((c: St, u: Partial<St>) => ({ ...c, ...u }), {
    error: null,
    checking: false,
    confirming: false,
    preview: null,
    ownAddressMode: false,
  });
  const seqRef = useRef(0);
  // Set before the first await so a second tap in the same frame finds it.
  const buying = useRef(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const ln = p.profileEditLnAddress;
  const ownAddressUsername = ln.toLowerCase().endsWith(SUFFIX)
    ? ln.slice(0, -SUFFIX.length)
    : ln;
  const cand = uc.getOwnLightningAddressInputCandidate(ln);
  const isOwnAddressDraft = cand !== null && cand.issue !== "invalid_format";
  const unreg = p.unregisteredOwnLightningAddress;
  const canCheck = p.isProfileEditing && unreg !== null && !unreg.issue;
  const username = unreg?.username ?? null;
  useEffect(() => {
    const seq = ++seqRef.current;
    patch({ error: null, preview: null, checking: false });
    if (!canCheck || username === null) return;
    const ctrl = new AbortController();
    const req = {
      makeNip98AuthHeader: (u: string, m: string, b?: Record<string, string>) =>
        npubAuth(nsec, u, m, b),
      serverBaseUrl: url,
      signal: ctrl.signal,
      username,
    };
    const timer = setTimeout(() => {
      patch({ checking: true });
      void uc
        .requestOwnLightningAddressClaimPreview(req)
        .then((res) => {
          if (seq !== seqRef.current) return;
          if (res.kind === "available") patch({ preview: res });
          else if (res.kind === "error") patch({ error: res.message });
          else if (res.kind !== "invalid") patch({ error: t(MSG[res.kind]) });
        })
        .finally(() => {
          if (seq === seqRef.current) patch({ checking: false });
        });
    }, 1_000);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [canCheck, nsec, t, url, username]);
  const { preview, ...ui } = st;
  const qSat = preview?.invoice.amountSat ?? null;
  const insufficientBalance =
    qSat !== null && Number.isFinite(qSat) && qSat > avail;
  const offered = preview !== null && preview.username === username;
  const offerRef = useLatest({ preview, username });
  const a = qSat === null ? null : fmt(qSat);
  const purchaseLabel = a
    ? t("claimOwnLightningAddressPurchaseFor").replace(
        "{amount}",
        `${a.approxPrefix}${a.amountText} ${a.unitLabel}`,
      )
    : t("claimOwnLightningAddressPurchase");
  const purchase = async () => {
    if (
      !preview ||
      !offered ||
      claimStore.claim ||
      bal.cashuIsBusy ||
      buying.current
    )
      return;
    if (insufficientBalance) return patch({ error: t("payInsufficient") });
    if (preview.invoice.expiresAtSec <= nowSeconds())
      return patch({ error: t("claimOwnLightningAddressInvoiceInvalid") });
    const cmds = cmdsAtom?.read();
    if (!cmds) return;
    buying.current = true;
    patch({ error: null, confirming: true });
    const runClaim = async () => {
      if (claimStore.readStored() !== null) return null;
      const ok = () =>
        open.current &&
        offerRef.current.preview === preview &&
        offerRef.current.username === preview.username;
      if (!ok()) return null;
      return uc.purchaseOwnLightningAddressClaim({
        availableBalanceSat: avail,
        isStillOffered: ok,
        makeNip98AuthHeader: (u, m, b) => npubAuth(nsec, u, m, b),
        payLightningInvoiceWithCashu: (inv) =>
          cmds.payLightningInvoiceWithCashu(inv),
        preview,
        rememberClaim: claimStore.remember,
        serverBaseUrl: url,
      });
    };
    try {
      const fn = () => oac.holdingWalletWork(lc, runClaim);
      const res = await lc.withTabLockIfFree({
        ...oac.OWN_ADDRESS_CLAIM_LOCK,
        fn,
      });
      if (res?.kind === "refused") patch({ error: t(MSG[res.reason]) });
    } catch (e) {
      patch({ error: getUnknownErrorMessage(e, t("payFailed")) });
    } finally {
      buying.current = false;
      patch({ confirming: false });
    }
  };
  const setMode = (ownAddressMode: boolean, v: string) => {
    patch({ ownAddressMode });
    p.setProfileEditLnAddress(v);
  };
  const purchaseDisabled = Boolean(
    claimStore.claim ||
    !offered ||
    bal.cashuIsBusy ||
    insufficientBalance ||
    st.checking ||
    !cmdsAtom,
  );
  return {
    ...ui,
    changeLnAddress: (txt: string) => {
      if (txt.includes("@")) patch({ ownAddressMode: false });
      p.setProfileEditLnAddress(txt);
    },
    insufficientBalance,
    isOwnAddressDraft,
    ownAddressSuffix: SUFFIX,
    ownAddressUsername,
    purchase,
    purchaseDisabled,
    purchaseLabel,
    restoreLnAddress: (addr: string) => setMode(false, addr),
    startOwnAddress: () =>
      setMode(true, isOwnAddressDraft ? ownAddressUsername : ""),
  };
};

import * as LSH from "@linky-fit/linkshu";
import * as LR from "@linky-fit/linkstr-react";
import type { CashuOperationId, OnchainTransferId } from "@linky-fit/linksync";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import * as Sess from "@linky-fit/linky-core/state/session";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as UI from "@linky-fit/ui";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { Redirect, useIsFocused } from "expo-router";
import * as React from "react";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { useLinkshuCommands } from "./useLinkshuCommands";
export { useLinkshuCommands };
const {
  createElement: h,
  useCallback: cb,
  useContext: ctx,
  useEffect: eff,
  useMemo: memo,
  useRef: ref,
  useState: st,
} = React;
const useV = LR.useAtomValue;
const useS = LR.useAtomSet;
type CP<C extends React.ElementType> = React.ComponentProps<C> &
  React.Attributes;
type UIKeys = {
  [K in keyof typeof UI]: (typeof UI)[K] extends React.ElementType ? K : never;
}[keyof typeof UI];
type UP<K extends UIKeys> = CP<(typeof UI)[K]>;
type NC<K extends UIKeys> = Omit<UP<K>, "children">;
type N = React.ReactNode;
export type BtnP = Omit<UP<"Button">, "children" | "onPress">;
export type StackP = UP<"Stack">;
export const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;
export const parsePositiveSat = (raw: string): number => {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const useLoadedBalance = () => {
  const b = RW.useWalletBalance(useV(Sess.platformAtom).config.mainMintUrl);
  return RW.useWalletInventory().loaded ? b : null;
};
export const useWalletCommands = () =>
  useV(SW.walletCommandsAtom)?.read ?? null;
export const useHeldWhile = <A>(v: A, held: boolean): A => {
  const [s, set] = st(v);
  if (!held && s !== v) set(v);
  return held ? s : v;
};
export const useSingleFlight = <A = void>(fn: (arg: A) => Promise<void>) => {
  const on = ref(false);
  const [busy, set] = st(false);
  const run = cb(
    async (arg: A) => {
      if (on.current) return;
      on.current = true;
      set(true);
      try {
        await fn(arg);
      } finally {
        on.current = false;
        set(false);
      }
    },
    [fn],
  );
  return { busy, run };
};
export const useTick = (active: boolean, ms = 1_000): number => {
  const [now, set] = st(Date.now);
  eff(() => {
    if (!active) return;
    const id = setInterval(() => set(Date.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
};
export const useObserveAtom = <T extends string>(
  atom: Atom.Writable<T | null>,
  id: T | null,
) => {
  const foc = useIsFocused();
  const set = useS(atom);
  eff(() => {
    if (!foc || id === null) return;
    set(id);
    return () => set((c) => (c === id ? null : c));
  }, [foc, id, set]);
};
export const topupInvoiceRequestAtom = Atom.keepAlive(
  Atom.make<number | null>(null),
);
export const useForgetTopupInvoiceRequestOffRoute = (rk: string) => {
  const set = useS(topupInvoiceRequestAtom);
  eff(() => {
    if (rk !== "topupInvoice") set(null);
  }, [rk, set]);
};
// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
export const useLegacyAcceptedTokenDrain = () => {
  const { kv } = useV(Sess.platformAtom);
  const rx = useLinkshuCommands()?.receiveCashuToken ?? null;
  eff(() => {
    if (rx) void LW.drainLegacyAcceptedCashuToken(kv, rx);
  }, [kv, rx]);
};
export const useLnurlTargetPreview = (
  target: string,
  sat: number,
  setAmt: React.Dispatch<React.SetStateAction<string>>,
) => {
  const { t } = RM.useTranslation();
  const ln = RW.useLnurlPayPreview(
    target,
    useV(Sess.platformAtom).config.lnurlProxyOrigin,
  );
  eff(() => {
    if (ln.fixedAmountSat === null) return;
    const s = String(ln.fixedAmountSat);
    setAmt((c) => (c === s ? c : s));
  }, [ln.fixedAmountSat, setAmt]);
  const rangeError = target
    ? RW.getLnurlPayAmountRangeError(ln.preview, sat || Number.NaN, t)
    : null;
  return {
    ...ln,
    rangeError,
    commentAllowed: target ? (ln.preview?.commentAllowed ?? 0) : 0,
    blocked:
      Boolean(target) &&
      (ln.loading || ln.error !== null || rangeError !== null),
  };
};
export interface MintMoveOffer {
  readonly move: RW.ConfirmedMintMove;
  readonly paymentSat?: number;
}
export const mintMoveOfferAtom = Atom.keepAlive(
  Atom.make<MintMoveOffer | null>(null),
);
const moveOf = (p: LSH.MintMovePlan): RW.ConfirmedMintMove => ({
  sourceMint: p.fromMint,
  targetMint: p.toMint,
  sourceBalance: p.sourceBalance,
  maxFromSource: p.sourceBalance,
  targetBalance: p.targetBalance,
});
const useMoveCtx = () => ({
  main: useV(Sess.platformAtom).config.mainMintUrl,
  def: useV(SW.defaultMintAtom),
  setOffer: useS(mintMoveOfferAtom),
  setStatus: RM.useSetStatus(),
  t: RM.useTranslation().t,
});
export const useMintMoveOffer = () => {
  const { main, def, setOffer, setStatus, t } = useMoveCtx();
  const { perMint } = RW.useWalletInventory().balances;
  return cb(
    (pay?: {
      fromMint: LSH.MintUrl;
      toMint: LSH.MintUrl;
      amountSat: number;
    }) => {
      const plan = SW.planDefaultMintMove(perMint, def, main);
      if (!plan) return setStatus(t("cashuMeltToMainMintUnavailable"));
      if (pay && (pay.fromMint !== plan.fromMint || pay.toMint !== plan.toMint))
        return setStatus(t("payInsufficient"));
      setOffer({
        move: moveOf(plan),
        ...(pay ? { paymentSat: pay.amountSat } : {}),
      });
    },
    [perMint, def, main, setOffer, setStatus, t],
  );
};
export const useReplanMintMoveOffer = () => {
  const { main, def, setOffer, setStatus, t } = useMoveCtx();
  const { priceMintMove } = RW.useMoveMintFunds({ exactEstimates: true });
  return cb(
    async (b: LSH.WalletBalances, paySat: number | undefined) => {
      const close = (m: string) => (setOffer(null), setStatus(m));
      if (paySat !== undefined && paySat <= b.spendable)
        return close(t("mintMoveNoLongerNeeded"));
      const plan = SW.planDefaultMintMove(b.perMint, def, main);
      if (
        !plan ||
        (paySat !== undefined &&
          !LSH.mintMoveCovers({ plan, amount: paySat, spendable: b.spendable }))
      )
        return close(
          t(
            paySat === undefined
              ? "cashuMeltToMainMintUnavailable"
              : "payInsufficient",
          ),
        );
      const offer: MintMoveOffer = {
        move: moveOf(plan),
        ...(paySat === undefined ? {} : { paymentSat: paySat }),
      };
      const pr = await priceMintMove({
        sourceMint: offer.move.sourceMint,
        targetMint: offer.move.targetMint,
      });
      if (
        pr._tag === "Estimated" &&
        (paySat === undefined ||
          (offer.move.targetBalance ?? 0) + pr.estimate.amount >= paySat)
      )
        return setOffer(offer);
      close(
        pr._tag === "Failed"
          ? `${t("mintMoveEstimateFailed")}: ${pr.detail}`
          : t(
              pr._tag === "Unavailable"
                ? "mintMoveUnavailable"
                : "payInsufficient",
            ),
      );
    },
    [def, main, priceMintMove, setOffer, setStatus, t],
  );
};
export const useCanRestoreTokens = () =>
  (Sess.sessionSecrets(useV(Sess.sessionAtom))?.slip39Seed ?? "").trim() !== "";
export const useWalletTokens = () => {
  const main = useV(Sess.platformAtom).config.mainMintUrl;
  const { replace } = Nav.useNavigate();
  const bot = Nav.useTabsAtBottom();
  return RW.useWalletTokens(
    memo<RW.WalletTokensNavigation>(
      () => ({
        leaveToWallet: () => Nav.openTab("wallet", bot),
        openToken: (id) =>
          replace(
            id === null ? { kind: "cashuTokens" } : { kind: "cashuToken", id },
          ),
        openContacts: () => Nav.openTab("contacts", bot),
      }),
      [replace, bot],
    ),
    main,
  );
};
export const useWalletNavigation = () => {
  const { openTab, push, replace } = Nav.useNavigate();
  const reg = ctx(LR.RegistryContext);
  return memo(() => {
    const leaveToWallet = () => openTab("wallet");
    return {
      leaveToWallet,
      afterTokenSaved: (d: RW.SaveCashuDestination) =>
        d === "wallet" ? leaveToWallet() : replace({ kind: "cashuTokens" }),
      openScanned: (d: RW.ScanDestination) => {
        if (d.route === "contact") return push({ kind: "contact", id: d.id });
        if (d.route === "profile") return openTab("profile");
        if (d.route === "lnAddressPay") {
          reg.set(SW.lnAddressPayAtom, {
            amount: "",
            note: "",
            contactId: null,
          });
          reg.set(SW.lnAddressPayTargetAtom, d.lnAddress);
        } else if (d.route === "lnInvoicePay")
          reg.set(SW.lnInvoicePayTargetAtom, d.invoice);
        else if (d.route === "bankPayment") {
          reg.set(SW.bankPaymentEditsAtom, null);
          reg.set(SW.bankPaymentPayloadAtom, d.spdPayload);
        } else if (d.route === "onchainSend")
          reg.set(SW.onchainSendPrefillAtom, {
            payoutAddress: d.payoutAddress,
            amount: d.amount ?? null,
          });
        else {
          reg.set(SW.recurringPaymentPrefillAtom, {
            contactId: d.contactId,
            amountSat: d.amountSat,
          });
          return push({ kind: "recurringPaymentNew" });
        }
        push({ kind: d.route });
      },
    };
  }, [openTab, push, reg, replace]);
};
export const sub = (s: string, ...vs: readonly string[]) =>
  vs.reduce((a, v) => a.replace(/\{[^}]+\}/, v), s);
export const col = (p: StackP | StackP["gap"], ...c: N[]) =>
  h(UI.Stack, typeof p === "string" ? { gap: p } : p, ...c);
export const ctr = (gap: StackP["gap"], ...c: N[]) =>
  h(UI.Stack, { alignItems: "center", gap }, ...c);
export const row = (p: UP<"Row"> | StackP["gap"], ...c: N[]) =>
  h(UI.Row, typeof p === "string" ? { gap: p } : p, ...c);
export const rowC = (gap: StackP["gap"], ...c: N[]) =>
  h(UI.Row, { alignItems: "center", gap }, ...c);
export const rowB = (gap: StackP["gap"], ...c: N[]) =>
  h(
    UI.Row,
    { justifyContent: "space-between", alignItems: "center", gap },
    ...c,
  );
export const txt = (s: N, p?: NC<"Text">) => h(UI.Text, p ?? null, s);
export const cap = (
  s: N,
  p?: boolean | (NC<"Text"> & { center?: boolean }),
) => {
  const { center, ...r } = typeof p === "boolean" ? { center: p } : (p ?? {});
  return h(
    UI.Text,
    {
      variant: "caption",
      color: "$colorMuted",
      ...(center ? { textAlign: "center" as const } : {}),
      ...r,
    },
    s,
  );
};
export const muted = (s: N, p?: NC<"Text">) =>
  h(UI.Text, { color: "$colorMuted", ...p }, s);
const bp = (p?: BtnP | string): BtnP | undefined =>
  typeof p === "string" ? { testID: p } : p;
export const btn = (l: N, fn: () => unknown, p?: BtnP | string) =>
  h(UI.Button, { onPress: () => void fn(), ...bp(p) }, l);
export const sbtn = (l: N, fn: () => unknown, p?: BtnP | string) =>
  btn(l, fn, { variant: "secondary", ...bp(p) });
export const gbtn = (l: N, fn: () => unknown, p?: BtnP | string) =>
  btn(l, fn, { variant: "ghost", size: "sm", ...bp(p) });
export const ibtn = (
  icon: UI.IconName,
  l: string,
  fn: () => unknown,
  p?: Omit<UP<"IconButton">, "icon" | "accessibilityLabel" | "onPress">,
) =>
  h(UI.IconButton, {
    icon,
    accessibilityLabel: l,
    onPress: () => void fn(),
    ...p,
  });
export const lr = (
  title: UP<"ListRow">["title"],
  p?: Omit<UP<"ListRow">, "title">,
) => h(UI.ListRow, { title, ...p });
export const kv = (
  title: string,
  value: string,
  testID?: string,
  icon?: UI.IconName,
) => h(UI.ListRow, { key: title, title, value, testID, icon });
export const pill = (
  label: string,
  tone?: UI.PillProps["tone"],
  p?: Omit<UI.PillProps, "label" | "tone">,
) => h(UI.Pill, { size: "sm", label, tone, ...p });
export const notice = (
  title: string,
  tone: UI.NoticeProps["tone"] = "danger",
  p?: Omit<UP<"Notice">, "title" | "tone">,
) => h(UI.Notice, { tone, title, ...p });
export const empty = (title: string, p?: Omit<UP<"EmptyState">, "title">) =>
  h(UI.EmptyState, { title, ...p });
export const loading = (label: string) => h(UI.LoadingState, { label });
export const sec = (p: NC<"Section"> | string | undefined, ...c: N[]) =>
  h(UI.Section, { ...(typeof p === "string" ? { title: p } : p), children: c });
export const field = (
  label: string,
  value: string,
  onChangeText: (v: string) => void,
  p?: Omit<UP<"TextField">, "label" | "value" | "onChangeText">,
) => h(UI.TextField, { label, value, onChangeText, ...p });
export const dlg = (
  p: Omit<UP<"Dialog">, "open" | "onOpenChange"> & {
    open?: boolean;
    off: () => void;
  },
) =>
  h(UI.Dialog, {
    open: p.open ?? true,
    onOpenChange: (o: boolean) => !o && p.off(),
    ...p,
  });
export const redirectUp = (r: Nav.Route | null, fb: Nav.Route) =>
  h(Redirect, { href: Nav.routePath((r && Nav.upOf(r)) ?? fb) });
export const itemScreen = (
  r: Nav.Route | null,
  fb: Nav.Route,
  nf: boolean,
  body: N | null,
  lbl: string,
  sp?: Omit<CP<typeof AppScreen>, "route" | "children">,
) =>
  !r || nf
    ? redirectUp(r, fb)
    : h(AppScreen, { route: r, ...sp, children: body ?? loading(lbl) });
const settled = () => {};
let prev: Promise<void> = Promise.resolve();
// Serialize operator deliveries so a slower read cannot overwrite a newer revision.
export const applyOnchainOperatorUpdate: typeof LW.applyOnchainTransferAppMessage =
  (ev, c) => {
    const next = prev.then(() => LW.applyOnchainTransferAppMessage(ev, c));
    prev = next.then(settled, settled);
    return next;
  };
export const openOnchainTransferIdAtom = Atom.keepAlive(
  Atom.make<OnchainTransferId | null>(null),
);
export const useObserveOpenTransfer = (id: OnchainTransferId | null) =>
  useObserveAtom(openOnchainTransferIdAtom, id);
export const useOnchainCommands = () => {
  const { push, replace } = Nav.useNavigate();
  return RW.useOnchainTransferCommands(
    useV(Sess.platformAtom).config.onchainOperator,
    memo(
      () => ({
        openChat: (id) => push({ kind: "chat", id }),
        openTransfer: (id) => replace({ kind: "onchainTransfer", id }),
        rememberPaidSends: true,
      }),
      [push, replace],
    ),
  );
};
export const tokenSendsInFlightAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<CashuOperationId>>([]),
);
export const sendIssuedTokenOnce = async (
  reg: AtomRegistry.AtomRegistry,
  id: CashuOperationId,
  send: () => Promise<void>,
) => {
  if (reg.get(tokenSendsInFlightAtom).includes(id)) return;
  reg.update(tokenSendsInFlightAtom, (ids) => [...ids, id]);
  try {
    await send();
  } finally {
    reg.update(tokenSendsInFlightAtom, (ids) => ids.filter((x) => x !== id));
  }
};

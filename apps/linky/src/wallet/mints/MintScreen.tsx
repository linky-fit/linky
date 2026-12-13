import type * as Lsh from "@linky-fit/linkshu";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import * as Sess from "@linky-fit/linky-core/state/session";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useMemo, useState } from "react";
import { readClipboardText, useCopyText } from "../../contacts/helpers";
import { AppScreen } from "../../navigation/AppScreen";
import * as Nav from "../../navigation/navigate";
import { presetMints } from "../../platform/config";
import * as H from "../hooks";
import { AmountKeypad } from "../screens";
type Est = {
  move: RW.MintMove;
  sourceBalance: number;
  estimate: Lsh.AutoswapEstimate;
};
const BADGE: Record<U.MintBadgeKind, I18nKey> = {
  default: "defaultMintBadge",
  recommended: "recommendedMintBadge",
  test: "testMintBadge",
};
const R_MINTS = { kind: "mints" } as const;
const R_NEW = { kind: "mintNew" } as const;
const id = (m: string) => m;
const sat = (n: number, lang: string) =>
  U.formatDisplayAmountText(n, {
    displayCurrency: "sat",
    fiatRates: null,
    lang,
  });
const useListedMints = () => {
  const { mainMintUrl } = useV(Sess.platformAtom).config;
  const { allowTestMints } = RW.useAllowTestMints();
  const def = RW.useDefaultMintUrl();
  const { deferredReceives, loaded, proofs } = RW.useWalletInventory();
  const holdings = useMemo(
    () => LW.mintHoldings(proofs, deferredReceives),
    [deferredReceives, proofs],
  );
  const selected = U.normalizeMintUrl(def ?? mainMintUrl) || mainMintUrl;
  const mints = useMemo(() => {
    const set = new Set<string>(presetMints.map(U.normalizeMintUrl));
    if (selected) set.add(selected);
    for (const [m, h] of holdings)
      if (h.balance > 0 || h.pending > 0) set.add(m);
    return [...set].filter((m) => !U.isHiddenTestMint(m, allowTestMints));
  }, [allowTestMints, holdings, selected]);
  return { holdings, mints: loaded ? mints : null, selected, allowTestMints };
};
const badge = (k: U.MintBadgeKind, t: (k: I18nKey) => string) =>
  H.pill(t(BADGE[k]), k === "test" ? "warning" : "accent");
const MintIcon = ({
  mint,
  size = "xs",
}: {
  mint: string;
  size?: UI.AvatarSize;
}) => {
  const { getMintIconUrl, markMintIconFailed } = RW.useMintIcons();
  return (
    <UI.Avatar
      name={U.formatMintLabel(mint)}
      uri={getMintIconUrl(mint).url ?? undefined}
      size={size}
      fallback={U.fallbackLetterOf(mint)}
      onError={markMintIconFailed}
    />
  );
};
const MintRow = (p: {
  mint: string;
  selected: boolean;
  chevron?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) => {
  const { t } = RM.useTranslation();
  const k = U.mintKindBadge(p.mint);
  return H.lr(U.formatMintLabel(p.mint), {
    leading: <MintIcon mint={p.mint} />,
    trailing: k ? badge(k, t) : undefined,
    chevron: p.chevron ?? true,
    disabled: p.disabled,
    selected: p.selected,
    onPress: p.onPress,
  });
};
const PendingPill = ({
  amount,
  size = "md",
}: {
  amount: number;
  size?: "sm" | "md";
}) =>
  H.pill(
    H.sub(
      RM.useTranslation().t("mintPendingAmount"),
      RM.useDisplayAmounts().formatDisplayedAmountText(amount),
    ),
    "warning",
    {
      testID: "mint-pending",
      size,
      leading: <UI.Icon name="Clock" size="sm" color="$warningText" />,
    },
  );
function MintFees({ mint }: { mint: string }) {
  const { lang, t } = RM.useTranslation();
  const url = U.normalizeMintUrl(mint);
  const row = RW.useMintInfoByUrl().get(url);
  const refresh = RW.useRefreshMintInfo();
  const ppk = LW.getMintFeePpk(row?.feesJson);
  const checkedAt = row?.lastCheckedAtSec ?? 0;
  useEffect(() => {
    if (ppk === null && U.nowSeconds() - checkedAt >= 60) void refresh(url);
  }, [checkedAt, ppk, refresh, url]);
  const ln = RW.useLightningFeeProbe(
    H.useLinkshuCommands()?.probeLightningFee ?? null,
    url,
  );
  // Typical Cashu payment spends ~6 proofs; express ppk in whole sats.
  const c = ppk === null ? null : Math.ceil((ppk * 6) / 1000);
  const lnVal =
    ln === "pending"
      ? "…"
      : ln === "failed"
        ? t("unknown")
        : `~${ln.percent.toFixed(1).replace(/\.0$/, "")} %`;
  const cVal =
    c === null ? t("unknown") : c === 0 ? sat(0, lang) : `~${sat(c, lang)}`;
  return H.col(
    { testID: "mint-fees", gap: "$xs" },
    H.kv(t("mintFeeCashuPayments"), cVal),
    H.kv(t("mintFeeLightningTopup"), sat(0, lang)),
    H.kv(t("mintFeeLightningPayments"), lnVal),
  );
}
export function MintNewScreen() {
  const { t } = RM.useTranslation();
  const { allowTestMints } = RW.useAllowTestMints();
  const applyDefault = RW.useApplyDefaultMint(
    useV(Sess.platformAtom).config.npubCash.serverUrl,
  );
  const busy = RW.useWalletOps().walletOpRunning;
  const setStatus = RM.useSetStatus();
  const { replace } = Nav.useNavigate();
  const [url, setUrl] = useState("");
  const add = H.useSingleFlight(async () => {
    const raw = url.trim();
    const cleaned = U.normalizeMintUrl(
      /^https?:\/\//i.test(raw) ? raw : `https://${raw}`,
    );
    let valid = false;
    try {
      valid =
        new URL(cleaned).hostname.includes(".") || U.isTestMintUrl(cleaned);
    } catch {
      valid = false;
    }
    if (!valid) return setStatus(t("mintUrlInvalid"));
    if (U.isHiddenTestMint(cleaned, allowTestMints))
      return setStatus(t("mintTestMintNotAllowed"));
    if (await applyDefault(cleaned)) replace({ kind: "mint", id: cleaned });
  });
  return (
    <AppScreen route={R_NEW}>
      {H.col(
        "$lg",
        H.field(t("mintAddUrl"), url, setUrl, {
          testID: "mint-url",
          placeholder: "https://…",
          disabled: add.busy,
          ...H.RAW,
        }),
        H.btn(t("mintAddButton"), add.run, {
          testID: "mint-add-submit",
          loading: add.busy,
          disabled: !url.trim() || busy || add.busy,
        }),
      )}
    </AppScreen>
  );
}
export function MintsScreen() {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { holdings, mints, selected } = useListedMints();
  const total = mints
    ? mints.reduce((s, m) => s + LW.holdingOf(holdings, m).balance, 0)
    : 0;
  const standard = mints ? mints.filter((m) => !U.isTestMintUrl(m)) : [];
  const test = mints ? mints.filter(U.isTestMintUrl) : [];
  const item = (m: string) => {
    const { balance, pending } = LW.holdingOf(holdings, m);
    const amt = fmt(balance);
    const sel = m === selected;
    return H.col(
      { key: m, testID: "mint-choice", gap: "$sm", paddingBottom: "$sm" },
      <MintRow
        mint={m}
        selected={sel}
        onPress={() => push({ kind: "mint", id: m })}
      />,
      (balance > 0 || pending > 0) &&
        H.col(
          { testID: "mint-holding", gap: "$sm" },
          H.row(
            { flexWrap: "wrap", gap: "$md" },
            balance > 0 && H.cap(amt),
            pending > 0 && <PendingPill amount={pending} size="sm" />,
          ),
          balance > 0 && balance < total && (
            <UI.Progress value={balance} max={total} accessibilityLabel={amt} />
          ),
        ),
      sel && <MintFees mint={m} />,
    );
  };
  return (
    <AppScreen route={R_MINTS} fill>
      {H.col(
        { flex: 1 },
        <UI.ScrollView flex={1}>
          <UI.Screen>
            {mints === null
              ? H.loading(t("loading"))
              : H.col(
                  {
                    gap: "$sm",
                    paddingBottom: UI.floatingActionButtonClearance,
                  },
                  ...standard.map(item),
                  test.length > 0 &&
                    H.col(
                      { testID: "mint-test-group", gap: "$sm" },
                      standard.length > 0 && <UI.Divider />,
                      ...test.map(item),
                    ),
                )}
          </UI.Screen>
        </UI.ScrollView>,
        <UI.FloatingActionButton
          icon="Plus"
          label={t("mintAdd")}
          testID="mint-add"
          onPress={() => push(R_NEW)}
        />,
      )}
    </AppScreen>
  );
}
function MintMoveFunds(p: {
  available: number;
  busy: boolean;
  onMoved: () => void;
  sourceMint: string;
  targets: readonly string[];
}) {
  const { t } = RM.useTranslation();
  const da = RM.useDisplayAmounts();
  const fmt = da.formatDisplayedAmountText;
  const { estimateMintMove, moveConfirmedMintFunds } = RW.useMoveMintFunds({
    exactEstimates: true,
  });
  const [targetMint, setTargetMint] = useState(p.targets[0] ?? "");
  const [edited, setEdited] = useState<string | null>(null);
  const amount = edited ?? String(p.available);
  const input = RW.useAmountInputKeypad({
    amount,
    onAmountChange: setEdited,
    displayAmounts: da,
    readClipboardText,
  });
  const [est, setEst] = useState<Est | null>(null);
  const target = p.targets.includes(targetMint) ? targetMint : p.targets[0];
  const n = Number.parseInt(amount.trim(), 10);
  const satAmt = Number.isSafeInteger(n) && n > 0 ? n : null;
  const sweep = satAmt === p.available;
  const move: RW.MintMove | null =
    target === undefined || satAmt === null || satAmt > p.available
      ? null
      : sweep
        ? { sourceMint: p.sourceMint, targetMint: target }
        : { sourceMint: p.sourceMint, targetMint: target, amountSat: satAmt };
  const cur =
    est &&
    move &&
    est.sourceBalance === p.available &&
    est.move.targetMint === move.targetMint &&
    est.move.amountSat === move.amountSat
      ? est
      : null;
  const priced = cur?.estimate ?? null;
  const exceeds = priced !== null && priced.totalFromSource > p.available;
  const rem =
    sweep && priced !== null && !exceeds
      ? p.available - priced.totalFromSource
      : 0;
  const estimate = H.useSingleFlight(async () => {
    if (!move) return;
    const res = await estimateMintMove(move);
    setEst(res ? { move, sourceBalance: p.available, estimate: res } : null);
  });
  const estLatest = RM.useLatest(estimate.run);
  const confirm = H.useSingleFlight(async () => {
    if (!cur) return;
    const res = await moveConfirmedMintFunds({
      sourceMint: cur.estimate.sourceMint,
      targetMint: cur.move.targetMint,
      amountSat: cur.estimate.amount,
      maxFromSource: cur.estimate.totalFromSource,
      sourceBalance: cur.sourceBalance,
      sweep: cur.move.amountSat === undefined,
    });
    if (res._tag === "NotMoved") return;
    setEst(null);
    if (res._tag === "Moved") {
      setEdited(null);
      p.onMoved();
    } else void estLatest.current();
  });
  if (p.targets.length === 0) return H.empty(t("mintMoveNoTarget"));
  return H.col(
    { testID: "mint-move-form", gap: "$sm" },
    H.sec(
      t("mintMoveTarget"),
      H.col(
        { role: "group", "aria-label": t("mintMoveTarget"), gap: "$xs" },
        ...p.targets.map((m) => (
          <MintRow
            key={m}
            mint={m}
            chevron={false}
            disabled={p.busy || confirm.busy}
            selected={m === target}
            onPress={() => setTargetMint(m)}
          />
        )),
      ),
    ),
    H.cap(H.sub(t("mintMoveMaximum"), fmt(p.available)), true),
    <AmountKeypad
      amount={amount}
      input={input}
      disabled={p.busy || confirm.busy}
    />,
    priced ? (
      <>
        {H.col(
          { "aria-label": t("mintMoveEstimate"), gap: "$xs" },
          H.kv(t("mintMoveArrives"), fmt(priced.amount)),
          H.kv(t("mintMoveFeeLightning"), fmt(priced.lightningFeeReserve)),
          H.kv(t("mintMoveFeeInput"), fmt(priced.inputFee)),
          H.kv(t("mintMoveTotal"), fmt(priced.totalFromSource)),
          rem > 0 && H.kv(t("mintMoveRemainder"), fmt(rem)),
        )}
        {exceeds
          ? H.notice(t("mintMoveExceedsBalance"))
          : H.muted(
              t(
                sweep && rem === 0
                  ? "mintMoveSweepNote"
                  : "mintMoveEstimateNote",
              ),
            )}
        {H.btn(t("mintMoveConfirm"), confirm.run, {
          testID: "mint-move-confirm",
          loading: confirm.busy,
          disabled: p.busy || confirm.busy || exceeds,
        })}
      </>
    ) : (
      H.sbtn(t("mintMoveEstimate"), estimate.run, {
        testID: "mint-move-estimate",
        loading: estimate.busy,
        disabled: p.busy || !move,
      })
    ),
  );
}
export function MintScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("mint");
  const { allowTestMints, mints } = useListedMints();
  const ownerKnown = Option.isSome(
    AsyncResult.value(useV(Sess.appOwnerIdAtom)),
  );
  const infos = useV(mintInfoDedupedAtom);
  const openable = useMemo(() => {
    if (mints === null || !ownerKnown) return null;
    const set = new Set(mints);
    for (const { canonicalUrl } of infos) {
      const m = U.normalizeMintUrl(canonicalUrl);
      if (m && !U.isHiddenTestMint(m, allowTestMints)) set.add(m);
    }
    return [...set];
  }, [allowTestMints, infos, mints, ownerKnown]);
  const mint = Nav.useRouteItem("mint", "id", openable, id);
  return H.itemScreen(
    route,
    R_MINTS,
    mint._tag === "NotFound",
    mint._tag === "Found" ? (
      <MintDetail key={mint.value} mint={mint.value} />
    ) : null,
    t("loading"),
  );
}
function MintDetail({ mint }: { mint: string }) {
  const { lang, t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const applyDefault = RW.useApplyDefaultMint(
    useV(Sess.platformAtom).config.npubCash.serverUrl,
  );
  const busy = RW.useWalletOps().walletOpRunning;
  const { allowTestMints, holdings, selected } = useListedMints();
  const deferrals = RW.useWalletInventory().deferredReceives.filter(
    (d) => U.normalizeMintUrl(d.mint) === mint,
  );
  const { discardCashuDeferredReceive } = H.useWalletTokens();
  const copyText = useCopyText();
  const row = RW.useMintInfoByUrl().get(mint) ?? null;
  const runtime = RW.useMintRuntime()(mint);
  const refresh = RW.useRefreshMintInfo();
  const deleteMint = RW.useDeleteMint();
  const setStatus = RM.useSetStatus();
  const { replace } = Nav.useNavigate();
  const [moveOpen, setMoveOpen] = useState(false);
  const [discarding, setDiscarding] = useState<Lsh.StoredOperation | null>(
    null,
  );
  const del = RM.useArmedAction(() => setStatus(t("deleteArmedHint")));
  const setDef = H.useSingleFlight(async () => {
    await applyDefault(mint);
  });
  const discard = H.useSingleFlight(async () => {
    if (!discarding) return;
    try {
      await discardCashuDeferredReceive(discarding.id);
    } finally {
      setDiscarding(null);
    }
  });
  const balance = LW.holdingOf(holdings, mint).balance;
  const isDef = mint === selected;
  const kindBadge = U.mintKindBadge(mint);
  const targets = [
    selected,
    ...[...holdings].filter(([, h]) => h.balance > 0).map(([m]) => m),
    ...presetMints,
  ]
    .map(U.normalizeMintUrl)
    .filter(
      (m, i, all) =>
        all.indexOf(m) === i &&
        m !== mint &&
        !U.isHiddenTestMint(m, allowTestMints),
    );
  const lastChecked = runtime?.lastCheckedAtSec ?? 0;
  const latency =
    runtime?.latencyMs != null ? `${runtime.latencyMs} ms` : t("unknown");
  const copyBtn = (txt: Lsh.TokenText | null, flex?: number) =>
    txt === null
      ? null
      : H.sbtn(t("cashuDeferredCopyToken"), () => copyText(txt), {
          icon: "Copy",
          flex,
          disabled: discard.busy,
        });
  const closeDiscard = () => {
    if (!discard.busy) setDiscarding(null);
  };
  return H.col(
    "$lg",
    H.col(
      "$md",
      H.row(
        { gap: "$sm", paddingBottom: "$sm" },
        <MintIcon mint={mint} size="sm" />,
        H.txt(U.formatMintLabel(mint), {
          variant: "title",
          testID: "mint-detail-name",
          numberOfLines: 1,
          flexShrink: 1,
        }),
        H.row(
          { testID: "mint-detail-badges", gap: "$sm" },
          isDef && badge("default", t),
          kindBadge && badge(kindBadge, t),
        ),
      ),
      !isDef &&
        H.sbtn(t("mintSetAsDefault"), setDef.run, {
          testID: "mint-set-default",
          loading: setDef.busy,
          disabled: busy || setDef.busy,
        }),
    ),
    <UI.Divider />,
    H.sec(
      t("mintFundsTitle"),
      H.kv(t("mintBalance"), fmt(balance), "mint-balance", "Wallet"),
      balance > 0 &&
        H.sbtn(t("mintMoveTitle"), () => setMoveOpen(true), {
          icon: "ArrowRight",
          testID: "mint-move-open",
          disabled: busy,
        }),
    ),
    deferrals.length > 0 && (
      <>
        <UI.Divider />
        {H.sec(
          t("mintPendingTitle"),
          ...deferrals.map((d) =>
            H.col(
              { key: d.id, testID: "mint-deferred-receive", gap: "$sm" },
              <PendingPill amount={d.amount} />,
              H.row(
                "$sm",
                copyBtn(d.tokenText, 1),
                H.sbtn(t("cashuDeferredDiscard"), () => setDiscarding(d), {
                  flex: 1,
                }),
              ),
            ),
          ),
        )}
      </>
    ),
    discarding &&
      H.dlg({
        off: closeDiscard,
        title: t("cashuDeferredDiscardTitle"),
        description: H.sub(
          t("cashuDeferredDiscardBody"),
          fmt(discarding.amount),
        ),
        actions: (
          <>
            {copyBtn(discarding.tokenText)}
            {H.btn(t("cashuDeferredDiscard"), discard.run, {
              variant: "danger",
              loading: discard.busy,
            })}
            {H.sbtn(t("cancel"), closeDiscard, { disabled: discard.busy })}
          </>
        ),
      }),
    balance > 0 && (
      <UI.Sheet
        open={moveOpen}
        onOpenChange={setMoveOpen}
        title={t("mintMoveTitle")}
      >
        <MintMoveFunds
          available={balance}
          busy={busy}
          onMoved={() => setMoveOpen(false)}
          sourceMint={mint}
          targets={targets}
        />
      </UI.Sheet>
    ),
    <UI.Divider />,
    H.sec(t("mintFees"), <MintFees mint={mint} />),
    row && (
      <>
        <UI.Divider />
        {H.sec(
          t("mintInfoTitle"),
          H.col(
            "$lg",
            H.kv(t("mintLatency"), latency, undefined, "Gauge"),
            H.sbtn(t("mintRefresh"), () => refresh(mint), {
              size: "sm",
              alignSelf: "flex-start",
            }),
            H.btn(
              t("mintDelete"),
              () =>
                del.confirm(() => {
                  deleteMint(mint);
                  replace(R_MINTS);
                }),
              { variant: del.armed ? "danger" : "secondary" },
            ),
            lastChecked > 0 &&
              H.cap(
                `${t("mintLastChecked")}: ${U.formatTimeAgo(lastChecked, lang)}`,
              ),
          ),
        )}
      </>
    ),
  );
}

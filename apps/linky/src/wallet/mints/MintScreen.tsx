import type {
  AutoswapEstimate,
  StoredOperation,
  TokenText,
} from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  holdingOf,
  mintHoldings,
} from "@linky-fit/linky-core/lib/mintHoldings";
import { getMintFeePpk } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import { useDefaultMintUrl } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useLightningFeeProbe } from "@linky-fit/linky-core/react/wallet/useLightningFeeProbe";
import * as mi from "@linky-fit/linky-core/react/wallet/useMintInfo";
import {
  useMoveMintFunds,
  type MintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet/mintInfo";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import * as mu from "@linky-fit/linky-core/utils/mint";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as U from "@linky-fit/ui";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Redirect } from "expo-router";
import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { readClipboardText, useCopyText } from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { presetMints } from "../../platform/config";
import { AmountKeypad } from "../AmountKeypad";
import { useWalletTokens } from "../tokens/useWalletTokens";
import { useLinkshuCommands } from "../useLinkshuCommands";
import { useSingleFlight } from "../useSingleFlight";

type BtnP = Omit<ComponentProps<typeof U.Button>, "children" | "onPress">;
type Est = {
  move: MintMove;
  sourceBalance: number;
  estimate: AutoswapEstimate;
};

const BADGE: Record<mu.MintBadgeKind, I18nKey> = {
  default: "defaultMintBadge",
  recommended: "recommendedMintBadge",
  test: "testMintBadge",
};
const R_MINTS = { kind: "mints" } as const;
const R_NEW = { kind: "mintNew" } as const;
const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;
const id = (m: string) => m;
const sat = (n: number, lang: string) =>
  formatDisplayAmountText(n, { displayCurrency: "sat", fiatRates: null, lang });
const cap = (s: string, center?: boolean) => (
  <U.Text
    variant="caption"
    color="$colorMuted"
    textAlign={center ? "center" : undefined}
  >
    {s}
  </U.Text>
);
const kv = (
  title: string,
  value: string,
  testID?: string,
  icon?: U.IconName,
) => (
  <U.ListRow
    key={title}
    title={title}
    value={value}
    testID={testID}
    icon={icon}
  />
);
const b = (l: string, on: () => unknown, p?: BtnP) => (
  <U.Button onPress={() => void on()} {...p}>
    {l}
  </U.Button>
);
const sb = (l: string, on: () => unknown, p?: BtnP) =>
  b(l, on, { variant: "secondary", ...p });

const useListedMints = () => {
  const { mainMintUrl } = useAtomValue(platformAtom).config;
  const { allowTestMints } = useAllowTestMints();
  const def = useDefaultMintUrl();
  const { deferredReceives, loaded, proofs } = useWalletInventory();
  const holdings = useMemo(
    () => mintHoldings(proofs, deferredReceives),
    [deferredReceives, proofs],
  );
  const selected = mu.normalizeMintUrl(def ?? mainMintUrl) || mainMintUrl;
  const mints = useMemo(() => {
    const set = new Set<string>(presetMints.map(mu.normalizeMintUrl));
    if (selected) set.add(selected);
    for (const [m, h] of holdings)
      if (h.balance > 0 || h.pending > 0) set.add(m);
    return [...set].filter((m) => !mu.isHiddenTestMint(m, allowTestMints));
  }, [allowTestMints, holdings, selected]);
  return { holdings, mints: loaded ? mints : null, selected, allowTestMints };
};

const badge = (k: mu.MintBadgeKind, t: (k: I18nKey) => string) => (
  <U.Pill
    size="sm"
    label={t(BADGE[k])}
    tone={k === "test" ? "warning" : "accent"}
  />
);

const MintIcon = ({
  mint,
  size = "xs",
}: {
  mint: string;
  size?: U.AvatarSize;
}) => {
  const { getMintIconUrl, markMintIconFailed } = mi.useMintIcons();
  const uri = getMintIconUrl(mint).url ?? undefined;
  return (
    <U.Avatar
      name={mu.formatMintLabel(mint)}
      uri={uri}
      size={size}
      fallback={mu.fallbackLetterOf(mint)}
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
  const { t } = useTranslation();
  const k = mu.mintKindBadge(p.mint);
  return (
    <U.ListRow
      leading={<MintIcon mint={p.mint} />}
      title={mu.formatMintLabel(p.mint)}
      trailing={k ? badge(k, t) : undefined}
      chevron={p.chevron ?? true}
      disabled={p.disabled}
      selected={p.selected}
      onPress={p.onPress}
    />
  );
};

const PendingPill = ({
  amount,
  size = "md",
}: {
  amount: number;
  size?: "sm" | "md";
}) => {
  const label = useTranslation()
    .t("mintPendingAmount")
    .replace("{amount}", useDisplayAmounts().formatDisplayedAmountText(amount));
  return (
    <U.Pill
      testID="mint-pending"
      tone="warning"
      size={size}
      leading={<U.Icon name="Clock" size="sm" color="$warningText" />}
      label={label}
    />
  );
};

function MintFees({ mint }: { mint: string }) {
  const { lang, t } = useTranslation();
  const url = mu.normalizeMintUrl(mint);
  const row = mi.useMintInfoByUrl().get(url);
  const refresh = mi.useRefreshMintInfo();
  const ppk = getMintFeePpk(row?.feesJson);
  const checkedAt = row?.lastCheckedAtSec ?? 0;
  useEffect(() => {
    if (ppk === null && nowSeconds() - checkedAt >= 60) void refresh(url);
  }, [checkedAt, ppk, refresh, url]);
  const ln = useLightningFeeProbe(
    useLinkshuCommands()?.probeLightningFee ?? null,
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
  return (
    <U.Stack testID="mint-fees" gap="$xs">
      {kv(t("mintFeeCashuPayments"), cVal)}
      {kv(t("mintFeeLightningTopup"), sat(0, lang))}
      {kv(t("mintFeeLightningPayments"), lnVal)}
    </U.Stack>
  );
}

export function MintNewScreen() {
  const { t } = useTranslation();
  const { allowTestMints } = useAllowTestMints();
  const applyDefault = useApplyDefaultMint(
    useAtomValue(platformAtom).config.npubCash.serverUrl,
  );
  const busy = useWalletOps().walletOpRunning;
  const setStatus = useSetStatus();
  const { replace } = useNavigate();
  const [url, setUrl] = useState("");
  const add = useSingleFlight(async () => {
    const raw = url.trim();
    const cleaned = mu.normalizeMintUrl(
      /^https?:\/\//i.test(raw) ? raw : `https://${raw}`,
    );
    let valid = false;
    try {
      valid =
        new URL(cleaned).hostname.includes(".") || mu.isTestMintUrl(cleaned);
    } catch {
      valid = false;
    }
    if (!valid) return setStatus(t("mintUrlInvalid"));
    if (mu.isHiddenTestMint(cleaned, allowTestMints))
      return setStatus(t("mintTestMintNotAllowed"));
    if (await applyDefault(cleaned)) replace({ kind: "mint", id: cleaned });
  });
  const submit = b(t("mintAddButton"), add.run, {
    testID: "mint-add-submit",
    loading: add.busy,
    disabled: !url.trim() || busy || add.busy,
  });
  return (
    <AppScreen route={R_NEW}>
      <U.Stack gap="$lg">
        <U.TextField
          testID="mint-url"
          label={t("mintAddUrl")}
          value={url}
          onChangeText={setUrl}
          placeholder="https://…"
          disabled={add.busy}
          {...RAW}
        />
        {submit}
      </U.Stack>
    </AppScreen>
  );
}

export function MintsScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const fmt = useDisplayAmounts().formatDisplayedAmountText;
  const { holdings, mints, selected } = useListedMints();
  const total = mints
    ? mints.reduce((s, m) => s + holdingOf(holdings, m).balance, 0)
    : 0;
  const standard = mints ? mints.filter((m) => !mu.isTestMintUrl(m)) : [];
  const test = mints ? mints.filter(mu.isTestMintUrl) : [];
  const item = (m: string) => {
    const { balance, pending } = holdingOf(holdings, m);
    const amt = fmt(balance);
    const sel = m === selected;
    return (
      <U.Stack key={m} testID="mint-choice" gap="$sm" paddingBottom="$sm">
        <MintRow
          mint={m}
          selected={sel}
          onPress={() => push({ kind: "mint", id: m })}
        />
        {(balance > 0 || pending > 0) && (
          <U.Stack testID="mint-holding" gap="$sm">
            <U.Row flexWrap="wrap" gap="$md">
              {balance > 0 && cap(amt)}
              {pending > 0 && <PendingPill amount={pending} size="sm" />}
            </U.Row>
            {balance > 0 && balance < total && (
              <U.Progress
                value={balance}
                max={total}
                accessibilityLabel={amt}
              />
            )}
          </U.Stack>
        )}
        {sel && <MintFees mint={m} />}
      </U.Stack>
    );
  };
  const body =
    mints === null ? (
      <U.LoadingState label={t("loading")} />
    ) : (
      <U.Stack gap="$sm" paddingBottom={U.floatingActionButtonClearance}>
        {standard.map(item)}
        {test.length > 0 && (
          <U.Stack testID="mint-test-group" gap="$sm">
            {standard.length > 0 && <U.Divider />}
            {test.map(item)}
          </U.Stack>
        )}
      </U.Stack>
    );
  return (
    <AppScreen route={R_MINTS} fill>
      <U.Stack flex={1}>
        <U.ScrollView flex={1}>
          <U.Screen>{body}</U.Screen>
        </U.ScrollView>
        <U.FloatingActionButton
          icon="Plus"
          label={t("mintAdd")}
          testID="mint-add"
          onPress={() => push(R_NEW)}
        />
      </U.Stack>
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
  const { t } = useTranslation();
  const da = useDisplayAmounts();
  const fmt = da.formatDisplayedAmountText;
  const { estimateMintMove, moveConfirmedMintFunds } = useMoveMintFunds({
    exactEstimates: true,
  });
  const [targetMint, setTargetMint] = useState(p.targets[0] ?? "");
  const [edited, setEdited] = useState<string | null>(null);
  const amount = edited ?? String(p.available);
  const input = useAmountInputKeypad({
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
  const move: MintMove | null =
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

  const estimate = useSingleFlight(async () => {
    if (!move) return;
    const res = await estimateMintMove(move);
    setEst(res ? { move, sourceBalance: p.available, estimate: res } : null);
  });
  const estLatest = useLatest(estimate.run);
  const confirm = useSingleFlight(async () => {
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

  if (p.targets.length === 0)
    return <U.EmptyState title={t("mintMoveNoTarget")} />;
  const confirmBtn = b(t("mintMoveConfirm"), confirm.run, {
    testID: "mint-move-confirm",
    loading: confirm.busy,
    disabled: p.busy || confirm.busy || exceeds,
  });
  const estBtn = sb(t("mintMoveEstimate"), estimate.run, {
    testID: "mint-move-estimate",
    loading: estimate.busy,
    disabled: p.busy || !move,
  });
  return (
    <U.Stack testID="mint-move-form" gap="$sm">
      <U.Section title={t("mintMoveTarget")}>
        <U.Stack role="group" aria-label={t("mintMoveTarget")} gap="$xs">
          {p.targets.map((m) => (
            <MintRow
              key={m}
              mint={m}
              chevron={false}
              disabled={p.busy || confirm.busy}
              selected={m === target}
              onPress={() => setTargetMint(m)}
            />
          ))}
        </U.Stack>
      </U.Section>
      {cap(t("mintMoveMaximum").replace("{amount}", fmt(p.available)), true)}
      <AmountKeypad
        amount={amount}
        input={input}
        disabled={p.busy || confirm.busy}
      />
      {priced ? (
        <>
          <U.Stack aria-label={t("mintMoveEstimate")} gap="$xs">
            {kv(t("mintMoveArrives"), fmt(priced.amount))}
            {kv(t("mintMoveFeeLightning"), fmt(priced.lightningFeeReserve))}
            {kv(t("mintMoveFeeInput"), fmt(priced.inputFee))}
            {kv(t("mintMoveTotal"), fmt(priced.totalFromSource))}
            {rem > 0 && kv(t("mintMoveRemainder"), fmt(rem))}
          </U.Stack>
          {exceeds ? (
            <U.Notice tone="danger" title={t("mintMoveExceedsBalance")} />
          ) : (
            <U.Text color="$colorMuted">
              {t(
                sweep && rem === 0
                  ? "mintMoveSweepNote"
                  : "mintMoveEstimateNote",
              )}
            </U.Text>
          )}
          {confirmBtn}
        </>
      ) : (
        estBtn
      )}
    </U.Stack>
  );
}

export function MintScreen() {
  const { t } = useTranslation();
  const route = useRoute("mint");
  const { allowTestMints, mints } = useListedMints();
  const ownerKnown = Option.isSome(
    AsyncResult.value(useAtomValue(appOwnerIdAtom)),
  );
  const infos = useAtomValue(mintInfoDedupedAtom);
  const openable = useMemo(() => {
    if (mints === null || !ownerKnown) return null;
    const set = new Set(mints);
    for (const { canonicalUrl } of infos) {
      const m = mu.normalizeMintUrl(canonicalUrl);
      if (m && !mu.isHiddenTestMint(m, allowTestMints)) set.add(m);
    }
    return [...set];
  }, [allowTestMints, infos, mints, ownerKnown]);
  const mint = useRouteItem("mint", "id", openable, id);
  if (route === null || mint._tag === "NotFound")
    return <Redirect href={routePath((route && upOf(route)) ?? R_MINTS)} />;
  return (
    <AppScreen route={route}>
      {mint._tag === "Loading" ? (
        <U.LoadingState label={t("loading")} />
      ) : (
        <MintDetail key={mint.value} mint={mint.value} />
      )}
    </AppScreen>
  );
}

function MintDetail({ mint }: { mint: string }) {
  const { lang, t } = useTranslation();
  const fmt = useDisplayAmounts().formatDisplayedAmountText;
  const applyDefault = useApplyDefaultMint(
    useAtomValue(platformAtom).config.npubCash.serverUrl,
  );
  const busy = useWalletOps().walletOpRunning;
  const { allowTestMints, holdings, selected } = useListedMints();
  const deferrals = useWalletInventory().deferredReceives.filter(
    (d) => mu.normalizeMintUrl(d.mint) === mint,
  );
  const { discardCashuDeferredReceive } = useWalletTokens();
  const copyText = useCopyText();
  const row = mi.useMintInfoByUrl().get(mint) ?? null;
  const runtime = mi.useMintRuntime()(mint);
  const refresh = mi.useRefreshMintInfo();
  const deleteMint = mi.useDeleteMint();
  const setStatus = useSetStatus();
  const { replace } = useNavigate();
  const [moveOpen, setMoveOpen] = useState(false);
  const [discarding, setDiscarding] = useState<StoredOperation | null>(null);
  const del = useArmedAction(() => setStatus(t("deleteArmedHint")));
  const setDef = useSingleFlight(async () => {
    await applyDefault(mint);
  });
  const discard = useSingleFlight(async () => {
    if (!discarding) return;
    try {
      await discardCashuDeferredReceive(discarding.id);
    } finally {
      setDiscarding(null);
    }
  });

  const balance = holdingOf(holdings, mint).balance;
  const isDef = mint === selected;
  const kindBadge = mu.mintKindBadge(mint);
  const targets = [
    selected,
    ...[...holdings].filter(([, h]) => h.balance > 0).map(([m]) => m),
    ...presetMints,
  ]
    .map(mu.normalizeMintUrl)
    .filter(
      (m, i, all) =>
        all.indexOf(m) === i &&
        m !== mint &&
        !mu.isHiddenTestMint(m, allowTestMints),
    );
  const lastChecked = runtime?.lastCheckedAtSec ?? 0;
  const latency =
    runtime?.latencyMs !== null && runtime?.latencyMs !== undefined
      ? `${runtime.latencyMs} ms`
      : t("unknown");
  const copyBtn = (txt: TokenText | null, flex?: number) =>
    txt === null
      ? null
      : sb(t("cashuDeferredCopyToken"), () => copyText(txt), {
          icon: "Copy",
          flex,
          disabled: discard.busy,
        });
  const closeDiscard = () => {
    if (!discard.busy) setDiscarding(null);
  };
  const onDelete = () =>
    del.confirm(() => {
      deleteMint(mint);
      replace(R_MINTS);
    });
  const defBtn = sb(t("mintSetAsDefault"), setDef.run, {
    testID: "mint-set-default",
    loading: setDef.busy,
    disabled: busy || setDef.busy,
  });
  const moveBtn = sb(t("mintMoveTitle"), () => setMoveOpen(true), {
    icon: "ArrowRight",
    testID: "mint-move-open",
    disabled: busy,
  });
  const refBtn = sb(t("mintRefresh"), () => refresh(mint), {
    size: "sm",
    alignSelf: "flex-start",
  });
  const delBtn = b(t("mintDelete"), onDelete, {
    variant: del.armed ? "danger" : "secondary",
  });

  return (
    <U.Stack gap="$lg">
      <U.Stack gap="$md">
        <U.Row gap="$sm" paddingBottom="$sm">
          <MintIcon mint={mint} size="sm" />
          <U.Text
            variant="title"
            testID="mint-detail-name"
            numberOfLines={1}
            flexShrink={1}
          >
            {mu.formatMintLabel(mint)}
          </U.Text>
          <U.Row testID="mint-detail-badges" gap="$sm">
            {isDef && badge("default", t)}
            {kindBadge && badge(kindBadge, t)}
          </U.Row>
        </U.Row>
        {!isDef && defBtn}
      </U.Stack>
      <U.Divider />
      <U.Section title={t("mintFundsTitle")}>
        {kv(t("mintBalance"), fmt(balance), "mint-balance", "Wallet")}
        {balance > 0 && moveBtn}
      </U.Section>
      {deferrals.length > 0 && (
        <>
          <U.Divider />
          <U.Section title={t("mintPendingTitle")}>
            {deferrals.map((d) => (
              <U.Stack key={d.id} testID="mint-deferred-receive" gap="$sm">
                <PendingPill amount={d.amount} />
                <U.Row gap="$sm">
                  {copyBtn(d.tokenText, 1)}
                  {sb(t("cashuDeferredDiscard"), () => setDiscarding(d), {
                    flex: 1,
                  })}
                </U.Row>
              </U.Stack>
            ))}
          </U.Section>
        </>
      )}
      {discarding && (
        <U.Dialog
          open
          onOpenChange={(o) => !o && closeDiscard()}
          title={t("cashuDeferredDiscardTitle")}
          description={t("cashuDeferredDiscardBody").replace(
            "{amount}",
            fmt(discarding.amount),
          )}
          actions={
            <>
              {copyBtn(discarding.tokenText)}
              {b(t("cashuDeferredDiscard"), discard.run, {
                variant: "danger",
                loading: discard.busy,
              })}
              {sb(t("cancel"), closeDiscard, { disabled: discard.busy })}
            </>
          }
        />
      )}
      {balance > 0 && (
        <U.Sheet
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
        </U.Sheet>
      )}
      <U.Divider />
      <U.Section title={t("mintFees")}>
        <MintFees mint={mint} />
      </U.Section>
      {row && (
        <>
          <U.Divider />
          <U.Section title={t("mintInfoTitle")}>
            <U.Stack gap="$lg">
              {kv(t("mintLatency"), latency, undefined, "Gauge")}
              {refBtn}
              {delBtn}
              {lastChecked > 0 &&
                cap(
                  `${t("mintLastChecked")}: ${formatTimeAgo(lastChecked, lang)}`,
                )}
            </U.Stack>
          </U.Section>
        </>
      )}
    </U.Stack>
  );
}

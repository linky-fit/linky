import { linkyWebAppUrl } from "../linkyWebApp";
import * as L from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import * as UI from "@linky-fit/ui";
import { Effect } from "effect";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Heading, PageCard, PageHeader, SiteLayout } from "../SiteLayout";
import * as P from "../sitePreferences";
import { copy } from "./copy";
import {
  getErrorMessage,
  inspectToken,
  redeemToken,
  type TokenSnapshot,
} from "./wallet";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const CHANGE_NPUB =
  "npub1xuxvcnmw4drf8duzalvalxrfxjvwtrjdmwxy0ez2e62uje4drrvqu6pz2w";
const fiat: Record<
  Exclude<P.SiteDisplayCurrency, "btc" | "sat">,
  [string, Exclude<keyof L.FiatRates, "fetchedAtMs">]
> = {
  chf: ["CHF", "chfPerBtc"],
  czk: ["Kč", "czkPerBtc"],
  eur: ["EUR", "eurPerBtc"],
  usd: ["USD", "usdPerBtc"],
};
const tags: Record<P.SiteLocale, string> = {
  cs: "cs-CZ",
  de: "de-DE",
  sk: "sk-SK",
  en: "en-US",
};
const readRates = () => {
  try {
    return L.decodeFiatRates(
      localStorage.getItem(L.FIAT_RATES_CACHE_STORAGE_KEY),
    );
  } catch {
    return null;
  }
};
const formatAmount = (
  sat: number,
  currency: P.SiteDisplayCurrency,
  rates: L.FiatRates | null,
  lang: P.SiteLocale,
) => {
  const sats = Number.isFinite(sat) ? Math.max(0, Math.trunc(sat)) : 0;
  const fmt = (n: number, max = 0) =>
    new Intl.NumberFormat(tags[lang], { maximumFractionDigits: max }).format(n);
  if (currency === "btc") return { value: fmt(sats / 1e8, 8), unit: "₿" };
  if (currency !== "sat" && rates) {
    const [unit, k] = fiat[currency];
    return {
      value: `${sats > 0 ? "~" : ""}${fmt(Math.round((sats / 1e8) * rates[k]))}`,
      unit,
    };
  }
  return { value: fmt(sats), unit: "sat" };
};
const openInWallet = (token: string) => {
  const enc = encodeURIComponent(token.trim());
  if (!enc || typeof window === "undefined") return;
  const ctrl = new AbortController();
  const stop = () => {
    ctrl.abort();
    clearTimeout(t1);
    clearTimeout(t2);
  };
  const go = (u: string) =>
    ctrl.signal.aborted || document.visibilityState !== "visible"
      ? stop()
      : location.assign(u);
  document.addEventListener(
    "visibilitychange",
    () => document.visibilityState !== "visible" && stop(),
    { signal: ctrl.signal },
  );
  addEventListener("pagehide", stop, { signal: ctrl.signal });
  const t1 = setTimeout(() => go(`web+cashu://receive?token=${enc}`), 700);
  const t2 = setTimeout(() => {
    stop();
    location.assign(`${linkyWebAppUrl}/#wallet?cashu=${enc}`);
  }, 1600);
  go(`cashu://receive?token=${enc}`);
};
const tokenFromUrl = () => {
  for (const [source, raw] of [
    ["hash", location.hash],
    ["search", location.search],
  ] as const) {
    const s = raw.slice(1).trim();
    if (!s) continue;
    const q = new URLSearchParams(s);
    const named = (
      q.get("token") ??
      q.get("cashu") ??
      q.get("cashutoken") ??
      ""
    ).trim();
    const token = named.startsWith("cashu") ? named : decodeURIComponent(s);
    if (token.startsWith("cashu")) return { source, token };
  }
  return { source: null, token: "" };
};
const setHashToken = (token: string) => {
  const url = new URL(location.href);
  url.search = "";
  url.hash = token ? encodeURIComponent(token) : "";
  history.replaceState(null, "", url.toString());
};
const forwardChange = async (token: string) => {
  const to = LS.decodeNpub(CHANGE_NPUB);
  if (!to) throw new Error("Invalid npub");
  const relays = (
    import.meta.env.VITE_NOSTR_RELAYS || LS.DEFAULT_NOSTR_RELAYS.join(",")
  )
    .split(",")
    .map((u: string) => LS.RelayUrl.make(u.trim()));
  await LS.runLinkstr(
    {
      secretKey: LS.NostrSecretKey.make(
        crypto.getRandomValues(new Uint8Array(32)),
      ),
      readRelays: relays,
      writeRelays: relays,
      allowInsecureLocalhost:
        import.meta.env.VITE_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
    },
    Effect.flatMap(LS.Chat, (chat) =>
      chat.sendToken(
        new LS.TokenMessageDraft({ to, token: LS.CashuTokenText.make(token) }),
      ),
    ),
  );
};

interface CashuState {
  input: string;
  active: string;
  snap: TokenSnapshot | null;
  tokErr: "invalid" | "unknown" | null;
  address: string;
  redeemErr: string | null;
  success: string | null;
  inspecting: boolean;
  redeeming: boolean;
  showOptions: boolean;
  mintIcon: string;
}
const initState: CashuState = {
  input: "",
  active: "",
  snap: null,
  tokErr: null,
  address: "",
  redeemErr: null,
  success: null,
  inspecting: false,
  redeeming: false,
  showOptions: false,
  mintIcon: L.GENERIC_MINT_ICON_DATA_URL,
};

const opt = (
  icon: UI.IconName,
  title: string,
  desc: string,
  body: ReactNode,
) => (
  <S gap="$md" $wide={{ flex: 1 }}>
    <R gap="$sm">
      <UI.Icon name={icon} color="$colorMuted" />
      <T variant="title" color="$colorStrong">
        {title}
      </T>
    </R>
    <T color="$colorMuted">{desc}</T>
    {body}
  </S>
);

export default function CashuPage() {
  const [locale, setLocale] = P.useSiteLocale();
  const [currency, setCurrency] = useState(P.getInitialSiteDisplayCurrency);
  const [rates, setRates] = useState<L.FiatRates | null>(readRates);
  const [st, setSt] = useState<CashuState>(initState);
  const patch = (p: Partial<CashuState>) => setSt((s) => ({ ...s, ...p }));
  const lockedRef = useRef(false);
  const t = copy[locale];
  const { wide } = UI.useMedia();
  const errMsg =
    st.tokErr === "invalid"
      ? t.statusSpent
      : st.tokErr === "unknown"
        ? t.validUnknown
        : null;
  const sat = st.snap?.isValid ? st.snap.amount : (st.snap?.totalAmount ?? 0);
  const displayed = useMemo(
    () => formatAmount(sat, currency, rates, locale),
    [currency, sat, rates, locale],
  );

  useEffect(
    () => localStorage.setItem(P.siteDisplayCurrencyStorageKey, currency),
    [currency],
  );

  useEffect(() => {
    let off = false;
    let ctrl: AbortController | null = null;
    const sync = async () => {
      const cached = readRates();
      if (!off) setRates(cached);
      if (!L.isFiatRatesStale(cached)) return;
      ctrl = new AbortController();
      const next = await L.fetchFiatRates(ctrl.signal).catch(() => null);
      if (!next || off) return;
      try {
        localStorage.setItem(
          L.FIAT_RATES_CACHE_STORAGE_KEY,
          JSON.stringify(next),
        );
      } catch {
        /* optional */
      }
      setRates(next);
    };
    void sync();
    const id = setInterval(() => void sync(), L.FIAT_RATES_TTL_MS);
    return () => {
      off = true;
      ctrl?.abort();
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      const { source, token } = tokenFromUrl();
      patch({
        input: token,
        active: token,
        showOptions: false,
        success: null,
        redeemErr: null,
      });
      lockedRef.current = false;
      if (source === "search" && token) setHashToken(token);
    };
    sync();
    addEventListener("hashchange", sync);
    return () => removeEventListener("hashchange", sync);
  }, []);

  useEffect(() => {
    const trimmed = st.active.trim();
    if (!trimmed)
      return patch({
        snap: null,
        tokErr: null,
        mintIcon: L.GENERIC_MINT_ICON_DATA_URL,
      });
    let off = false;
    patch({ inspecting: true, tokErr: null });
    void inspectToken(trimmed)
      .then(
        (snap) =>
          !off &&
          patch({
            snap,
            mintIcon: snap.iconUrl,
            tokErr: snap.isValid ? null : "invalid",
          }),
      )
      .catch(
        () =>
          !off &&
          patch({
            snap: null,
            mintIcon: L.GENERIC_MINT_ICON_DATA_URL,
            tokErr: "unknown",
          }),
      )
      .finally(() => !off && patch({ inspecting: false }));
    return () => {
      off = true;
    };
  }, [st.active]);

  const onRedeem = async () => {
    if (lockedRef.current) return;
    const [trimmed, addr] = [
      st.active.trim(),
      L.stripLightningPrefix(st.address).trim().toLowerCase(),
    ];
    if (!trimmed || !L.isLightningAddress(addr)) return;
    lockedRef.current = true;
    patch({ redeemErr: null, redeeming: true });
    try {
      const res = await redeemToken(trimmed, addr, t.redeemLnurlComment);
      const next = res.changeToken?.trim() ?? "";
      if (next && res.changeAmount > 0) {
        try {
          await forwardChange(next);
        } catch {
          lockedRef.current = false;
          setHashToken(next);
          return patch({ input: next, active: next });
        }
      }
      setHashToken("");
      patch({
        input: "",
        active: "",
        snap: null,
        redeemErr: null,
        success: res.lightningAddress,
      });
    } catch (error) {
      patch({ redeemErr: getErrorMessage(error, t.redeemFailed) });
      lockedRef.current = false;
    } finally {
      patch({ redeeming: false });
    }
  };

  const nextCurrency =
    P.siteDisplayCurrencies[
      (P.siteDisplayCurrencies.indexOf(currency) + 1) %
        P.siteDisplayCurrencies.length
    ] ?? "sat";
  const body = st.inspecting ? (
    <UI.LoadingState label={t.loadingToken} />
  ) : st.snap && !st.snap.isValid ? (
    <R gap="$sm" flexWrap="wrap">
      <UI.Pill label={t.statusSpent} tone="danger" />
      <T color="$colorMuted">{t.spentInfo}</T>
    </R>
  ) : st.snap ? (
    <>
      <T color="$colorMuted">{t.payoutIntro}</T>
      <UI.Button
        variant="accent"
        size="sm"
        alignSelf="flex-start"
        aria-expanded={st.showOptions}
        onPress={() => patch({ showOptions: !st.showOptions })}
      >
        {st.showOptions ? t.collapseOptionsLabel : t.expandOptionsLabel}
      </UI.Button>
      {st.showOptions ? (
        <>
          <UI.Divider />
          <S gap="$xxl" $wide={{ flexDirection: "row" }}>
            {opt(
              "Zap",
              t.lightningAddressLabel,
              t.lightningOptionDescription,
              <UI.Form onSubmit={() => void onRedeem()}>
                <UI.TextField
                  id="cashu-ln-address"
                  label={t.lightningAddressLabel}
                  hideLabel
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={st.address}
                  onChangeText={(address) =>
                    patch({ address, redeemErr: null })
                  }
                  placeholder={t.lightningAddressPlaceholder}
                />
                <UI.SubmitButton
                  variant="secondary"
                  loading={st.redeeming}
                  disabled={!L.isLightningAddress(st.address.trim())}
                >
                  {st.redeeming ? t.redeeming : t.redeemButton}
                </UI.SubmitButton>
                {st.redeemErr ? (
                  <UI.Notice tone="danger" title={st.redeemErr} />
                ) : null}
              </UI.Form>,
            )}
            <UI.Divider $wide={{ display: "none" }} />
            {opt(
              "Bean",
              t.cashuLabel,
              t.cashuOptionDescription,
              new TextEncoder().encode(st.active).length <= 2331 ? (
                <UI.QRCode
                  value={st.active}
                  accessibilityLabel={t.cashuLabel}
                  tooltip={t.cashuLabel}
                  onPress={() => void P.copyTextToClipboard(st.active)}
                />
              ) : null,
            )}
          </S>
        </>
      ) : null}
    </>
  ) : errMsg ? (
    <UI.Notice tone="danger" title={errMsg} />
  ) : (
    <T color="$colorMuted">{t.noTokenLoaded}</T>
  );

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content>
      {st.success ? (
        <PageCard testID="cashu-success">
          <S alignItems="center" gap="$md">
            <S
              width="$controlLg"
              height="$controlLg"
              borderRadius="$pill"
              backgroundColor="$accentSoft"
              alignItems="center"
              justifyContent="center"
            >
              <UI.Icon name="Check" size="lg" color="$accentText" />
            </S>
            <Heading variant="heading">{t.redeemConfirmed}</Heading>
            <T color="$colorMuted" textAlign="center">
              {t.redeemSuccessAddress.replace("{address}", st.success)}
            </T>
          </S>
        </PageCard>
      ) : st.active ? (
        <PageCard>
          <T eyebrow>Cashu</T>
          <R
            justifyContent="space-between"
            gap="$lg"
            $compact={{ flexDirection: "column", alignItems: "stretch" }}
          >
            <R gap="$md">
              {st.snap ? (
                <UI.Avatar
                  name={st.snap.mintHost}
                  uri={st.mintIcon}
                  onError={() =>
                    patch({ mintIcon: L.GENERIC_MINT_ICON_DATA_URL })
                  }
                />
              ) : null}
              <S gap="$xxs">
                <UI.Pressable
                  testID="cashu-token-amount"
                  aria-label={t.currencyLabel}
                  tooltip={t.currencyLabel}
                  onPress={() => setCurrency(nextCurrency)}
                  gap="$sm"
                  alignSelf="flex-start"
                  opacity={st.snap && !st.snap.isValid ? UI.opacity.dimmed : 1}
                >
                  <UI.Amount value={displayed.value} unit={displayed.unit} />
                  <UI.Icon name="Repeat" size="sm" color="$colorMuted" />
                </UI.Pressable>
                {st.snap?.mintHost ? (
                  <T variant="label" color="$colorMuted">
                    {st.snap.mintHost}
                  </T>
                ) : null}
              </S>
            </R>
            {st.snap?.isValid && !st.inspecting ? (
              <UI.Button
                icon="Send"
                tooltip={t.openInWalletLabel}
                onPress={() => openInWallet(st.active)}
              >
                {t.linkyPrimaryAction}
              </UI.Button>
            ) : null}
          </R>
          {body}
        </PageCard>
      ) : (
        <>
          <PageHeader
            eyebrow="Cashu"
            title={t.pageTitle}
            subtitle={t.subtitle}
            variant={wide ? "display" : "heading"}
          />
          <PageCard>
            <UI.Form
              onSubmit={() => {
                const v = st.input.trim();
                setHashToken(v);
                patch({ active: v, success: null, redeemErr: null });
                lockedRef.current = false;
              }}
              gap="$lg"
            >
              <UI.TextField
                id="cashu-token-input"
                label={t.tokenLabel}
                multiline
                minHeight="$column"
                value={st.input}
                onChangeText={(input) => patch({ input })}
                placeholder="cashuA..."
                spellCheck={false}
                error={errMsg ?? undefined}
              />
              <UI.SubmitButton
                alignSelf="flex-start"
                $compact={{ alignSelf: "stretch" }}
              >
                {t.showTokenButton}
              </UI.SubmitButton>
            </UI.Form>
          </PageCard>
        </>
      )}
    </SiteLayout>
  );
}

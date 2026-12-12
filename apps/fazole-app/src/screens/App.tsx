import type { TransactionId } from "@linky-fit/domain";
import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import * as UI from "@linky-fit/ui";
import { Result, Schema } from "effect";
import * as React from "react";
import * as F from "../copy";
import * as D from "../model";
import * as P from "../platform/browser";
import * as R from "../routing";
import * as A from "../services";
import { nowSeconds } from "../utils/time";

type Node = React.ReactNode;
type CP<T extends React.ElementType> = React.ComponentProps<T>;
const { useEffect, useMemo, useRef, useState } = React;
const { copy, t } = F;
const { ListRow, Row, Stack, Text } = UI;
const sheetW = {
  width: "100%",
  maxWidth: "$sheetWidth",
  alignSelf: "center",
} as const;
const fill = { flex: 1, gap: "$none", minHeight: 0 } as const;
const scrollP = {
  flex: 1,
  contentContainerStyle: { flexGrow: 1 },
  keyboardShouldPersistTaps: "handled",
} as const;
const ctr = { alignItems: "center" } as const;
const soft = { backgroundColor: "$neutralSoft" } as const;
const noAuto = {
  autoCapitalize: "none",
  autoComplete: "off",
  autoCorrect: false,
  spellCheck: false,
} as const;
const go = (r: R.Route) => () => P.navigateTo(r);
const toTerm = go("terminal");
const toSet = go("settings");
const toWel = go("welcome");
const ver = __APP_COMMIT_SHA__
  ? `${__APP_VERSION__} (${__APP_COMMIT_SHA__})`
  : __APP_VERSION__;
const kpLbl = {
  clear: t("kpClear"),
  decimal: F.numSep.decimal,
  delete: t("kpDelete"),
};
const navIcons: Record<R.Section, UI.IconName> = {
  terminal: "QrCode",
  history: "History",
  wallet: "Bitcoin",
  settings: "Settings",
};
const navItems = R.sections.map(
  (v): UI.NavItem<R.Section> => ({
    value: v,
    label: copy.sections[v],
    icon: navIcons[v],
    testID: `nav-${v}`,
  }),
);
const mainNav = navItems.filter((i) => i.value !== "settings");
const footNav = navItems.filter((i) => i.value === "settings");
const secOf = (r: R.Route): R.Section | null =>
  R.isSection(r)
    ? r
    : R.paymentIdOf(r) !== null
      ? "terminal"
      : r === R.supportRoute
        ? "settings"
        : null;
const statusTones: Record<D.PaymentStatus, UI.Tone> = {
  pending: "warning",
  paid: "accent",
  cancelled: "neutral",
};
const methodIcons: Record<D.PaymentMethod, UI.IconName> = {
  bank: "Landmark",
  lightning: "Zap",
  cashu: "Bitcoin",
};
const dayLabel = (s: number, n: number) => {
  const r = D.relativeDay(s, n);
  return r ? t(r) : F.fmtDay(s);
};
const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
const useBusy = () => {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return [busy, run] as const;
};
interface PaidBanner {
  key: string;
  title: string;
  amount: string;
  unit: string;
  payerPubkey: Pubkey | null;
}
let curB: PaidBanner | null = null;
let bTmr: ReturnType<typeof setTimeout> | null = null;
const bSubs = new Set<() => void>();
const setBanner = (b: PaidBanner | null) => {
  if (bTmr !== null) clearTimeout(bTmr);
  bTmr = b ? setTimeout(() => setBanner(null), 3_000) : null;
  curB = b;
  bSubs.forEach((fn) => fn());
};
const usePaidBanner = () =>
  React.useSyncExternalStore(
    (fn) => (bSubs.add(fn), () => void bSubs.delete(fn)),
    () => curB,
  );
type BP = Omit<CP<typeof UI.Button>, "children" | "onPress">;
type IP = Omit<
  CP<typeof UI.IconButton>,
  "icon" | "accessibilityLabel" | "onPress"
>;
type NP = Omit<CP<typeof UI.Notice>, "title">;
type FP = Omit<
  CP<typeof UI.TextField>,
  "testID" | "label" | "value" | "onChangeText"
>;
type DP = Omit<
  CP<typeof UI.Dialog>,
  "open" | "onOpenChange" | "title" | "closeLabel" | "testID" | "children"
>;
const mkB =
  (base?: BP) => (l: string, onPress: () => void, testID?: string, p?: BP) => (
    <UI.Button {...base} {...p} testID={testID} onPress={onPress}>
      {l}
    </UI.Button>
  );
const btn = mkB();
const btn2 = mkB({ variant: "secondary" });
const ghost = mkB({ variant: "ghost" });
const btnLg = mkB({ minHeight: "$controlLg" });
const ib = (icon: UI.IconName, l: string, onPress: () => void, p?: IP) => (
  <UI.IconButton
    size="sm"
    {...p}
    icon={icon}
    accessibilityLabel={l}
    onPress={onPress}
  />
);
const st = (gap: "$xs" | "$sm" | "$md" | "$lg", ...c: Node[]) => (
  <Stack gap={gap}>{c}</Stack>
);
const cst = (gap: "$sm" | "$md" | "$lg", ...c: Node[]) => (
  <Stack {...ctr} gap={gap}>
    {c}
  </Stack>
);
const box = (id: string, ...c: Node[]) => (
  <Stack gap="$lg" testID={id}>
    {c}
  </Stack>
);
const muted = (c: Node, p?: CP<typeof Text>) => (
  <Text color="$colorMuted" {...p}>
    {c}
  </Text>
);
const errN = (title: string) => <UI.Notice tone="danger" title={title} />;
const warnN = (title: string, description?: string) => (
  <UI.Notice tone="warning" title={title} description={description} />
);
const ntc = (title: string, p?: NP) => <UI.Notice title={title} {...p} />;
const fld = (
  id: string,
  l: string,
  v: string,
  onCh: (v: string) => void,
  p?: FP,
) => (
  <UI.TextField testID={id} label={l} value={v} onChangeText={onCh} {...p} />
);
const amt = (v: string, unit: string, size?: "md" | "xl", caption?: string) => (
  <UI.Amount value={v} unit={unit} size={size} caption={caption} />
);
const av = (
  name: string,
  uri?: string | null,
  p?: Omit<CP<typeof UI.Avatar>, "name" | "uri">,
) => <UI.Avatar name={name} uri={uri ?? undefined} {...p} />;
const pill = (
  label: string,
  tone?: UI.Tone,
  p?: Omit<CP<typeof UI.Pill>, "label" | "tone">,
) => <UI.Pill label={label} tone={tone} {...p} />;
const empty = (
  icon: UI.IconName,
  tk: F.CopyKey,
  dk: F.CopyKey,
  action?: Node,
) => (
  <UI.EmptyState
    icon={icon}
    title={t(tk)}
    description={t(dk)}
    action={action}
  />
);
type RowItem = readonly [string, string] | false | null | undefined;
const rows = (list: readonly RowItem[]) => (
  <Stack gap="$sm">
    {list
      .filter((r): r is readonly [string, string] => Boolean(r))
      .map(([k, v]) => (
        <Row key={k} justifyContent="space-between" alignItems="flex-start">
          <Text variant="label" fontWeight="$regular" color="$colorMuted">
            {k}
          </Text>
          <Text
            variant="label"
            flexShrink={1}
            textAlign="right"
            fontVariant={["tabular-nums"]}
            aria-label={`${k}: ${v}`}
          >
            {v}
          </Text>
        </Row>
      ))}
  </Stack>
);
const head = (title: string, desc: string, center?: boolean) => {
  const a = center ? "center" : undefined;
  return (
    <Stack alignItems={a} gap="$sm">
      <Text variant="heading" textAlign={a} role="heading">
        {title}
      </Text>
      {muted(desc, { textAlign: a })}
    </Stack>
  );
};
const doneBox = (
  id: string,
  title: string,
  bid: string,
  onC: () => void,
  p?: NP,
) => box(id, ntc(title, { tone: "accent", ...p }), btn(t("done"), onC, bid));
const backBar = (
  c: Node,
  onBack?: () => void,
  title?: string,
  p?: { icon?: "ArrowLeft" | "X"; label?: string; id?: string },
) => {
  const lead = onBack && (
    <UI.IconButton
      testID={p?.id}
      icon={p?.icon ?? "ArrowLeft"}
      accessibilityLabel={p?.label ?? t("back")}
      onPress={onBack}
    />
  );
  return (
    <Stack {...fill}>
      <UI.TopBar title={title} leading={lead} />
      {c}
    </Stack>
  );
};
const dlgBox = (
  title: string,
  onC: () => void,
  id: string,
  c: Node,
  p?: DP,
) => (
  <UI.Dialog
    open
    onOpenChange={(n) => !n && onC()}
    title={title}
    closeLabel={t("close")}
    testID={id}
    {...p}
  >
    {c}
  </UI.Dialog>
);
const confirmDlg = (
  onC: () => void,
  title: string,
  description: string,
  confirm: string,
  onOk: () => void,
) =>
  dlgBox(title, onC, "", null, {
    description,
    actions: (
      <>
        {btn(confirm, onOk, "confirm-dialog-confirm", { variant: "danger" })}
        {btn2(t("cancel"), onC)}
      </>
    ),
  });
const choiceRow = (
  id: string,
  title: string,
  sel: boolean,
  onP: () => void,
) => (
  <ListRow
    key={id}
    testID={id}
    title={title}
    selected={sel}
    chevron={false}
    onPress={onP}
  />
);
const langDlg = (onC: () => void) => {
  const items = P.LANGUAGES.map((o) =>
    choiceRow(`language-${o}`, P.LANGUAGE_NAMES[o], o === P.language, () =>
      o === P.language ? onC() : void P.switchLanguage(o),
    ),
  );
  return dlgBox(t("setLang"), onC, "language-dialog", items);
};
const shopAv = (s: D.ShopProfile) => (
  <Stack width={UI.size.iconSm} {...ctr}>
    {av(s.name ?? "", s.picture, { icon: "Store", size: "sm" })}
  </Stack>
);
const grp = (title: string, ...c: Node[]) => (
  <UI.Section title={title}>
    <UI.Card paddingVertical="$sm" gap="$none">
      {c}
    </UI.Card>
  </UI.Section>
);
const accErr: Record<D.CzechAccountErrorReason, string> = {
  invalidFormat: t("shopAccFmt"),
  invalidChecksum: t("shopAccSum"),
  unknownBank: t("shopAccBank"),
};
const isShopName = Schema.is(D.ShopName);
const useShopForm = (init?: D.ShopProfile | null) => {
  const [name, setName] = useState(init?.name ?? "");
  const [account, setAccount] = useState(
    init?.iban ? D.formatCzechIban(init.iban) : "",
  );
  const [touched, setTouched] = useState(account !== "");
  const [sub, setSub] = useState(false);
  let hint: string | undefined;
  let bad: string | undefined;
  let iban: D.CzechIban | null = null;
  if (account.trim()) {
    const p = /^\s*cz/iu.test(account)
      ? D.ibanToCzechAccount(account)
      : D.parseCzechAccount(account);
    if (Result.isFailure(p)) bad = accErr[p.failure];
    else {
      iban = D.czechAccountToIban(p.success);
      const bank = D.czechBankName(p.success.bankCode) ?? p.success.bankCode;
      hint = `${bank} · ${iban.replace(/(.{4})(?=.)/gu, "$1 ")}`;
    }
  }
  const tr = name.trim();
  const okName = !tr || isShopName(tr);
  const accE =
    sub || touched || /\/\s*\d{4}\s*$/u.test(account) ? bad : undefined;
  const fields = st(
    "$lg",
    fld("shop-name", t("shopName"), name, setName, {
      placeholder: t("shopNamePh"),
      hint: t("shopNameHint"),
      error: sub && !okName ? t("shopNameLong") : undefined,
      maxLength: 100,
      autoComplete: "organization",
    }),
    fld("shop-account", t("shopAcc"), account, setAccount, {
      ...noAuto,
      placeholder: "2000145399/0800",
      hint,
      error: accE,
      onBlur: () => setTouched(true),
      inputMode: "text",
    }),
  );
  return {
    fields,
    empty: !tr && !account.trim(),
    submit: (): D.ShopProfile | null => {
      setSub(true);
      return !okName || bad
        ? null
        : { name: tr || null, iban, picture: init?.picture ?? null };
    },
  };
};
type ContactState =
  | { kind: "idle" | "resolving" }
  | { kind: "resolved"; contact: A.ResolvedContact }
  | { kind: "failed"; failure: A.ContactFailure; address: string | null };
const contactErr = (f: A.ContactFailure, a: string | null) =>
  f === "invalid"
    ? t("contactInvalid")
    : f === "not-found"
      ? t("contactNotFound", a ?? "")
      : t("contactUnreach");
const useContactLookup = (text: string): ContactState => {
  const [ans, setAns] = useState<{ text: string; state: ContactState } | null>(
    null,
  );
  useEffect(() => {
    const inp = D.parseContactInput(text);
    if (!inp) return;
    const ctrl = new AbortController();
    const tmr = setTimeout(() => {
      void A.resolveContact(text, { signal: ctrl.signal }).then(
        (res) => {
          if (ctrl.signal.aborted) return;
          const state: ContactState = Result.isSuccess(res)
            ? { kind: "resolved", contact: res.success }
            : {
                kind: "failed",
                failure: res.failure,
                address: inp.kind === "nip05" ? inp.address : null,
              };
          setAns({ text, state });
        },
        () => undefined,
      );
    }, 400);
    return () => {
      ctrl.abort();
      clearTimeout(tmr);
    };
  }, [text]);
  return !D.parseContactInput(text)
    ? { kind: "idle" }
    : ans?.text === text
      ? ans.state
      : { kind: "resolving" };
};
const needsLookup = (text: string) => {
  const c = D.parseContactInput(text);
  return Boolean(
    c?.kind === "nip05" &&
    c.domain === D.DEFAULT_CONTACT_DOMAIN &&
    (text.includes("@") || !D.parseWithdrawTarget(text)),
  );
};
export function Page(p: {
  title?: string;
  centered?: boolean;
  testID?: string;
  children: Node;
}) {
  const just = p.centered ? "center" : "flex-start";
  const body = (
    <UI.ScrollView {...scrollP}>
      <UI.Screen {...sheetW} testID={p.testID} justifyContent={just} gap="$xl">
        {p.children}
      </UI.Screen>
    </UI.ScrollView>
  );
  if (!p.title) return body;
  return (
    <Stack {...fill}>
      <Stack {...sheetW}>
        <UI.TopBar title={p.title} />
      </Stack>
      {body}
    </Stack>
  );
}
export function UpdateBanner() {
  const [need, setNeed] = useState(false);
  useEffect(() => P.subscribeNeedRefresh(setNeed), []);
  if (!need) return null;
  const action = {
    label: t("updateApply"),
    onPress: () => void P.applyUpdate(),
  };
  return (
    <Stack gap="$none" backgroundColor="$accent">
      <UI.Notice
        solid
        title={t("updateAvail")}
        icon="RefreshCcw"
        action={action}
      />
    </Stack>
  );
}
export function AppShell() {
  const s = A.useSession();
  const device = A.useDevice();
  if (s._tag === "SignedIn") return <SignedIn />;
  if (s._tag === "Failed") {
    const [title, desc] = {
      otherTab: [t("errOtherTab"), t("errOtherTabDesc")],
      storageUnavailable: [t("errStorage"), t("errStorageDesc")],
      other: [t("errOpen"), t("errOpenDesc")],
    }[s.reason];
    return (
      <Page centered testID="open-failed-screen">
        {warnN(title, desc)}
        {btn(t("reload"), device.reload)}
      </Page>
    );
  }
  return (
    <Routed
      state={s._tag === "Opening" ? "opening" : "signedOut"}
      shop={null}
    />
  );
}
function SignedIn() {
  const shop = A.useLive((l) => l.shop, undefined);
  const hydrated = A.useAccountHydrated();
  const bnr = usePaidBanner();
  const prof = A.usePayerProfile(bnr?.payerPubkey ?? null);
  const state: R.AccountState =
    shop === undefined
      ? "opening"
      : shop !== null
        ? "ready"
        : hydrated
          ? "noShop"
          : "syncing";
  const avatar = bnr?.payerPubkey
    ? {
        name: prof?.name ?? F.shortNpub(bnr.payerPubkey),
        uri: prof?.picture ?? undefined,
      }
    : undefined;
  return (
    <>
      {bnr && (
        <UI.PaymentBanner
          key={bnr.key}
          title={bnr.title}
          amount={bnr.amount}
          unit={bnr.unit}
          direction="in"
          avatar={avatar}
          onDismiss={() => setBanner(null)}
        />
      )}
      <Routed state={state} shop={shop ?? null} />
    </>
  );
}
function Routed(p: { state: R.AccountState; shop: D.ShopProfile | null }) {
  const route = P.useRoute();
  const res = R.resolveRoute(route, p.state);
  const { wide } = UI.useMedia();
  useEffect(() => {
    if (res !== route) P.replaceRoute(res);
  }, [res, route]);
  if (res === "setup") return <SetupScreen />;
  if (res === "restore") return <RestoreScreen />;
  if (p.state === "opening") return <UI.LoadingState label={t("loading")} />;
  const sec = p.shop ? secOf(res) : null;
  if (!p.shop || !sec)
    return res === "restoring" ? <RestoringScreen /> : <WelcomeScreen />;
  const payId = R.paymentIdOf(res);
  const screen: Node =
    payId !== null ? (
      <PaymentScreen paymentId={payId} shop={p.shop} />
    ) : res === "terminal" ? (
      <TerminalScreen />
    ) : res === "history" ? (
      <HistoryScreen />
    ) : res === "wallet" ? (
      <WalletScreen shop={p.shop} />
    ) : res === "settings" ? (
      <SettingsScreen shop={p.shop} />
    ) : (
      <SupportChatScreen />
    );
  if (wide) {
    const hdr = p.shop.picture ? (
      av(p.shop.name ?? "", p.shop.picture, { icon: "Store" })
    ) : (
      <UI.Image
        src="/logo-tile.webp"
        width={44}
        height={44}
        borderRadius={12}
        aria-hidden
      />
    );
    return (
      <Row flex={1} gap="$none" alignItems="stretch">
        <UI.NavigationRail
          accessibilityLabel={t("nav")}
          header={hdr}
          items={mainNav}
          footerItems={footNav}
          value={sec}
          onValueChange={P.navigateTo}
        />
        <Stack flex={1} gap="$none" minWidth={0}>
          {screen}
        </Stack>
      </Row>
    );
  }
  if (!R.isSection(res) || res === "terminal") return screen;
  return (
    <Stack {...fill}>
      <Stack {...fill}>{screen}</Stack>
      <Stack data-safe-area="bottom" backgroundColor="$surface">
        <UI.TabBar
          accessibilityLabel={t("nav")}
          items={navItems}
          value={sec}
          onValueChange={P.navigateTo}
        />
      </Stack>
    </Stack>
  );
}
function WelcomeScreen() {
  const device = A.useDevice();
  const [lang, setLang] = useState(false);
  useEffect(() => device.prepareAccount(), [device]);
  const langBtn = ib("Languages", t("setLang"), () => setLang(true), {
    testID: "welcome-language",
    tooltip: t("setLang"),
  });
  const b1 = btnLg(t("welcomeSetup"), go("setup"), "welcome-setup", {
    icon: "Store",
  });
  const b2 = btnLg(t("welcomeRestore"), go("restore"), "welcome-restore", {
    variant: "secondary",
    icon: "KeyRound",
  });
  return (
    <Page testID="welcome-screen">
      <Stack marginTop={-UI.space.lg} marginHorizontal={-UI.space.xl}>
        <UI.TopBar trailing={langBtn} />
      </Stack>
      <Stack flexGrow={1} justifyContent="center" gap="$xl">
        <Stack {...ctr} gap="$lg" paddingVertical="$xl">
          <UI.Image
            src="/logo-tile.webp"
            width={112}
            height={112}
            borderRadius={31}
            aria-hidden
          />
          {cst(
            "$sm",
            <Text variant="display" color="$colorStrong">
              Fazole
            </Text>,
            muted(t("tagline"), { textAlign: "center" }),
          )}
        </Stack>
        {st("$sm", b1, b2)}
      </Stack>
      {lang && langDlg(() => setLang(false))}
    </Page>
  );
}
function SetupScreen() {
  const device = A.useDevice();
  const s = A.useSession();
  const form = useShopForm();
  const [saving, run] = useBusy();
  const [failed, setFailed] = useState(false);
  const noShop = s._tag === "SignedIn" && !saving;
  useEffect(() => device.prepareAccount(), [device]);
  const submit = () => {
    const shop = form.submit();
    if (!shop || saving) return;
    setFailed(false);
    void run(async () => {
      try {
        if (s._tag === "SignedIn") await s.services.shop.save(shop);
        else await device.createAccount(shop);
        toTerm();
      } catch (e) {
        console.warn("[fazole] shop setup failed", e);
        setFailed(true);
      }
    });
  };
  return backBar(
    <Page testID="setup-screen">
      {head(t("setupTitle"), t(noShop ? "setupNoShop" : "setupDesc"))}
      <UI.Form onSubmit={submit} gap="$xl">
        {form.fields}
        {failed && errN(t("setupFailed"))}
        <UI.SubmitButton testID="setup-submit" loading={saving}>
          {t(form.empty ? "setupLater" : "cont")}
        </UI.SubmitButton>
      </UI.Form>
      {noShop && ghost(t("startOver"), device.resetDevice)}
    </Page>,
    noShop ? undefined : toWel,
  );
}
function RestoreScreen() {
  const device = A.useDevice();
  const [seed, setSeed] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const restore = (text: string) => {
    if (busy) return;
    setErr(null);
    void run(async () => {
      if (Result.isFailure(await device.restoreAccount(text)))
        setErr(t("restoreInvalid"));
      else toTerm();
    });
  };
  const change = (text: string) => {
    const whole = text.length - seed.length > 1;
    setSeed(text);
    setErr(null);
    if (whole && D.looksLikeRecoverySeed(text)) restore(text);
  };
  const paste = () =>
    void P.pasteText().then((s) =>
      s === null ? setErr(t("restorePasteErr")) : change(s),
    );
  const seedFld = fld("restore-seed", t("restoreField"), seed, change, {
    ...noAuto,
    name: "password",
    type: "password",
    autoComplete: "current-password",
    autoFocus: true,
    error: err ?? undefined,
    trailing: ib("ClipboardPaste", t("paste"), paste, {
      testID: "restore-paste",
    }),
  });
  return backBar(
    <Page testID="restore-screen">
      {head(t("restoreTitle"), t("restoreDesc"))}
      <UI.Form onSubmit={() => restore(seed)} gap="$xl">
        {seedFld}
        <UI.SubmitButton
          testID="restore-submit"
          icon="RefreshCcw"
          loading={busy}
          disabled={!D.looksLikeRecoverySeed(seed)}
        >
          {t("restoreSubmit")}
        </UI.SubmitButton>
      </UI.Form>
    </Page>,
    toWel,
  );
}
function RestoringScreen() {
  const device = A.useDevice();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 20_000);
    return () => clearTimeout(id);
  }, []);
  const slowBox =
    slow &&
    st(
      "$md",
      warnN(t("restoringSlow"), t("restoringSlowDesc")),
      ghost(t("startOver"), device.resetDevice),
    );
  return (
    <Page centered testID="restoring-screen">
      {cst(
        "$lg",
        <UI.Spinner size="lg" />,
        <Text variant="title" textAlign="center" role="heading">
          {t("restoringTitle")}
        </Text>,
        muted(t("restoringDesc"), { textAlign: "center" }),
      )}
      {slowBox}
    </Page>
  );
}
function SupportChatScreen() {
  const { supportChat } = A.useAppServices();
  const chat = A.useLive((l) => l.supportChat, null);
  const [draft, setDraft] = useState("");
  const [sending, run] = useBusy();
  const [failed, setFailed] = useState(false);
  const [nowSec] = useState(nowSeconds);
  const list = useRef<React.ComponentRef<typeof UI.ScrollView>>(null);
  const newestIn = chat?.messages
    .filter((m) => m.direction === "in")
    .at(-1)?.createdAtSec;
  const unread = chat?.unread ?? false;
  useEffect(() => {
    if (unread && newestIn !== undefined) void supportChat.markSeen(newestIn);
  }, [supportChat, unread, newestIn]);
  const send = () => {
    const text = draft.trim();
    if (!text || sending) return;
    setFailed(false);
    void run(async () => {
      try {
        await supportChat.send(text);
        setDraft("");
      } catch (e) {
        console.warn("[fazole] support message not sent", e);
        setFailed(true);
      }
    });
  };
  const msgTime = (m: D.SupportMessage) => {
    const tm = F.fmtTime(m.createdAtSec);
    return m.direction === "in" || m.status === "sent"
      ? tm
      : `${tm} · ${t(m.status === "pending" ? "supSending" : "supFailed")}`;
  };
  const sendBtn = ib("Send", t("send"), send, {
    testID: "support-send",
    variant: "primary",
    loading: sending,
    disabled: !draft.trim(),
  });
  const inp = fld("support-input", t("supPh"), draft, setDraft, {
    hideLabel: true,
    placeholder: t("supPh"),
    onSubmitEditing: send,
    enterKeyHint: "send",
    error: failed ? t("supSendErr") : undefined,
    trailing: sendBtn,
  });
  const days = D.supportChatDays(chat?.messages ?? []).map((day) => (
    <Stack key={day.startSec} gap="$sm">
      <UI.DaySeparator label={dayLabel(day.startSec, nowSec)} />
      {day.messages.map((m) => (
        <UI.MessageBubble
          key={m.id}
          testID={`support-message-${m.direction}`}
          direction={m.direction === "in" ? "incoming" : "outgoing"}
          time={msgTime(m)}
        >
          {m.text}
        </UI.MessageBubble>
      ))}
    </Stack>
  ));
  return backBar(
    <>
      <UI.ScrollView
        {...scrollP}
        ref={list}
        onContentSizeChange={() => list.current?.scrollToEnd()}
      >
        <Stack
          testID="support-screen"
          flexGrow={1}
          {...sheetW}
          justifyContent="flex-end"
          gap="$md"
          paddingHorizontal="$xl"
          paddingVertical="$md"
        >
          {chat &&
            !chat.messages.length &&
            empty("MessageCircle", "supEmpty", "supEmptyDesc")}
          {days}
        </Stack>
      </UI.ScrollView>
      <Stack data-safe-area="bottom" {...sheetW}>
        <UI.MessageComposerFrame>{inp}</UI.MessageComposerFrame>
      </Stack>
    </>,
    toSet,
    t("supTitle"),
    { id: "support-back" },
  );
}
const keypadBody = (
  input: string,
  onKey: (k: D.KeypadKey) => void,
  label: string,
  btnId: string,
  loading: boolean,
  onConfirm: () => void,
  o?: {
    caption?: string;
    xl?: boolean;
    notice?: Node;
    btnIcon?: UI.IconName;
    id?: string;
  },
) => {
  const val = D.formatKeypadInput(input, F.numSep);
  const dis = !D.canRequestPayment(input);
  return (
    <Stack
      flex={1}
      {...sheetW}
      paddingHorizontal="$xl"
      paddingBottom="$xl"
      gap="$lg"
      testID={o?.id}
    >
      <Stack flex={1} justifyContent="center" minHeight="$hero">
        {amt(val, t("czk"), o?.xl ? "xl" : undefined, o?.caption)}
      </Stack>
      {o?.notice}
      <UI.Keypad
        accessibilityLabel={label}
        decimal
        labels={kpLbl}
        onKeyPress={onKey}
      />
      {btnLg(t("confirm"), onConfirm, btnId, {
        icon: o?.btnIcon,
        disabled: dis,
        loading,
      })}
    </Stack>
  );
};
type Tile = { kind: "choice"; choice: D.TipChoice } | { kind: "custom" };
const tiles: readonly Tile[] = [
  ...D.TIP_PRESETS.map((choice): Tile => ({ kind: "choice", choice })),
  { kind: "custom" },
  { kind: "choice", choice: { kind: "none" } },
];
const tileRows = [tiles.slice(0, 2), tiles.slice(2, 4), tiles.slice(4)];
const tileKey = (x: Tile) =>
  x.kind === "custom"
    ? "custom"
    : x.choice.kind === "percent"
      ? `${x.choice.percent}pct`
      : x.choice.kind === "fixed"
        ? `${x.choice.tipCzk / 100}czk`
        : "none";
const tileLbl = (x: Tile) =>
  x.kind === "custom"
    ? t("tipCustom")
    : x.choice.kind === "percent"
      ? `${x.choice.percent} %`
      : x.choice.kind === "fixed"
        ? `+${x.choice.tipCzk / 100} ${t("czk")}`
        : t("tipNone");
function TipStep(p: {
  base: D.CzkAmount;
  busy: boolean;
  onChoose: (c: D.TipChoice) => void;
  onBack: () => void;
}) {
  const [custom, setCustom] = useState<string | null>(null);
  const total = (c: D.TipChoice) => F.czk(D.withTip(p.base, c).amountCzk);
  if (custom !== null) {
    const tip = D.keypadAmount(custom);
    const onKey = (k: D.KeypadKey) =>
      setCustom((c) => D.pressKeypadKey(c ?? "", k));
    const onOk = () => p.onChoose({ kind: "fixed", tipCzk: tip });
    const cap = t("tipCustomTotal", total({ kind: "fixed", tipCzk: tip }));
    const body = keypadBody(
      custom,
      onKey,
      t("tipCustom"),
      "tip-custom-confirm",
      p.busy,
      onOk,
      {
        id: "tip-custom",
        caption: cap,
      },
    );
    return backBar(body, () => setCustom(null), t("tipCustom"));
  }
  const renderTile = (x: Tile) => {
    const isC = x.kind === "custom";
    return (
      <UI.OptionTile
        key={tileKey(x)}
        testID={`tip-${tileKey(x)}`}
        flex={1}
        minHeight="$row"
        disabled={p.busy}
        label={tileLbl(x)}
        onPress={() => (isC ? setCustom("") : p.onChoose(x.choice))}
      >
        <Text
          variant="title"
          textAlign="center"
          color={isC ? "$colorMuted" : "$colorStrong"}
        >
          {isC ? t("tipCustomHint") : total(x.choice)}
        </Text>
      </UI.OptionTile>
    );
  };
  return backBar(
    <Page centered testID="tip-step">
      {head(t("tipTitle"), t("tipBase", F.czk(p.base)), true)}
      <Stack gap="$md">
        {tileRows.map((r) => (
          <Row key={r.map(tileKey).join()} gap="$md" alignItems="stretch">
            {r.map(renderTile)}
          </Row>
        ))}
      </Stack>
    </Page>,
    p.onBack,
    undefined,
    { id: "tip-back" },
  );
}
function TerminalScreen() {
  const { payments } = A.useAppServices();
  const { wide } = UI.useMedia();
  const offerTips = A.useLive((l) => l.offerTips, undefined) !== false;
  const [input, setInput] = useState("");
  const [tipping, setTipping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [openedAt] = useState(nowSeconds);
  const [newest] = A.useLive((l) => l.records, null)?.directTransfers ?? [];
  const announcedRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !newest ||
      newest.receivedAtSec < openedAt ||
      announcedRef.current === newest.id
    )
      return;
    announcedRef.current = newest.id;
    const czk = D.directTransferCzk(newest);
    setBanner({
      key: newest.id,
      title: t("direct"),
      amount: czk === null ? F.whole(newest.sats) : F.czkV(czk),
      unit: czk === null ? copy.sat : t("czk"),
      payerPubkey: newest.payerPubkey,
    });
  }, [newest, openedAt]);
  const request = async (tip: D.TipChoice) => {
    setBusy(true);
    setFailed(false);
    try {
      const { amountCzk, tipCzk } = D.withTip(D.keypadAmount(input), tip);
      P.navigateTo(
        R.paymentRoute((await payments.create(amountCzk, tipCzk)).id),
      );
    } catch (e) {
      console.warn("[fazole] payment not created", e);
      setFailed(true);
      setBusy(false);
      setTipping(false);
    }
  };
  if (tipping)
    return (
      <TipStep
        base={D.keypadAmount(input)}
        busy={busy}
        onChoose={(c) => void request(c)}
        onBack={() => setTipping(false)}
      />
    );
  const menu = wide ? undefined : (
    <UI.IconButton
      testID="terminal-sections"
      icon="Menu"
      accessibilityLabel={copy.sections.history}
      onPress={go("history")}
    />
  );
  const onKey = (k: D.KeypadKey) => setInput((c) => D.pressKeypadKey(c, k));
  const onOk = () =>
    offerTips ? setTipping(true) : void request({ kind: "none" });
  return (
    <Stack flex={1} gap="$none" testID="terminal-screen">
      <UI.TopBar trailing={menu} />
      {keypadBody(input, onKey, t("amount"), "request-payment", busy, onOk, {
        xl: true,
        btnIcon: "QrCode",
        notice: failed ? errN(t("termFailed")) : null,
      })}
    </Stack>
  );
}
function PaymentScreen(p: { paymentId: string; shop: D.ShopProfile }) {
  const recs = A.useLive((l) => l.records, null);
  const pay =
    recs === null
      ? undefined
      : (recs.payments.find((x) => x.id === p.paymentId) ?? null);
  const notFound = (
    <Page centered>
      {empty(
        "CircleAlert",
        "payNotFound",
        "payNotFoundDesc",
        btn(t("backToTerminal"), toTerm),
      )}
    </Page>
  );
  const body =
    pay === undefined ? null : pay === null ? (
      notFound
    ) : (
      <PaymentBody payment={pay} shop={p.shop} />
    );
  return backBar(body, toTerm, t("payTitle"), {
    icon: "X",
    label: t("close"),
    id: "payment-close",
  });
}
const segOpts = [
  { value: "bank" as const, label: t("bank") },
  { value: "bitcoin" as const, label: "Bitcoin" },
];
const setAct = { label: t("openSettings"), onPress: toSet };
function PaymentBody({
  payment,
  shop,
}: {
  payment: D.Payment;
  shop: D.ShopProfile;
}) {
  const { payments } = A.useAppServices();
  const conn = A.useLive((l) => l.moneta, undefined);
  const [openedSettled] = useState(payment.status !== "pending");
  const [leg, setLeg] = useState<"bank" | "bitcoin">(() =>
    shop.iban !== null && payment.bitcoin === null ? "bank" : "bitcoin",
  );
  const celebrating = payment.status === "paid" && !openedSettled;
  useEffect(() => {
    if (!celebrating) return;
    setBanner({
      key: payment.id,
      title: t("paid"),
      amount: F.czkV(payment.amountCzk),
      unit: t("czk"),
      payerPubkey: payment.payerPubkey,
    });
    toTerm();
  }, [celebrating, payment.amountCzk, payment.id, payment.payerPubkey]);
  if (celebrating) return null;
  const amount = F.czkV(payment.amountCzk);
  if (payment.status !== "pending") {
    return (
      <Page testID="payment-settled">
        <Stack {...ctr} gap="$md" paddingVertical="$xl">
          {amt(amount, t("czk"))}
          {pill(copy.statuses[payment.status], statusTones[payment.status])}
        </Stack>
        {ntc(t("payClosed"))}
        {btn2(t("backToTerminal"), toTerm)}
      </Page>
    );
  }
  const spdVal = shop.iban
    ? D.buildSpd({
        iban: shop.iban,
        amount: payment.amountCzk,
        variableSymbol: payment.vs,
        ...(shop.name ? { recipientName: shop.name } : {}),
      })
    : "";
  const moneta =
    shop.iban && D.isMonetaIban(shop.iban) && conn !== undefined ? (
      conn?.iban !== shop.iban ? (
        ntc(t("monetaOffer"), {
          tone: "accent",
          description: t("monetaOfferDesc"),
          icon: "ShieldCheck",
          action: setAct,
        })
      ) : (
        <BankWatch paymentId={payment.id} />
      )
    ) : null;
  const markB =
    leg === "bank" &&
    shop.iban !== null &&
    btnLg(
      t("paid"),
      () => void payments.markPaid(payment.id),
      "payment-mark-paid",
      { icon: "Check" },
    );
  const cancelB = ghost(
    t("payCancel"),
    () => void payments.cancel(payment.id).then(toTerm),
    "payment-cancel",
  );
  const noAccN = ntc(t("payNoAcc"), {
    tone: "accent",
    description: t("payNoAccDesc"),
    icon: "Landmark",
    action: setAct,
  });
  return (
    <Page testID="payment-screen">
      <UI.SegmentedControl
        accessibilityLabel={t("method")}
        value={leg}
        onValueChange={setLeg}
        options={segOpts}
      />
      {leg === "bitcoin" ? (
        <BitcoinLeg payment={payment} />
      ) : shop.iban === null ? (
        st("$lg", amt(amount, t("czk"), "md"), noAccN)
      ) : (
        <>
          {cst(
            "$lg",
            <UI.QRCode
              testID="payment-bank-qr"
              badge="Landmark"
              accessibilityLabel={t("payBankQr", copy.czkAmount(amount))}
              value={spdVal}
            />,
            amt(amount, t("czk"), "md"),
            moneta,
          )}
          <UI.Card>
            {rows([
              [t("payVs"), payment.vs],
              [t("payAcc"), D.formatCzechIban(shop.iban)],
              shop.name !== null && [t("payRecipient"), shop.name],
            ])}
          </UI.Card>
        </>
      )}
      {st("$sm", markB, cancelB)}
    </Page>
  );
}
function BankWatch({ paymentId }: { paymentId: string }) {
  const { bankPayments } = A.useAppServices();
  const [st0, setSt] = useState<A.BankWatchState>("watching");
  useEffect(
    () => bankPayments.watch(paymentId, setSt),
    [bankPayments, paymentId],
  );
  if (st0 === "unauthorized")
    return ntc(t("bankTokenBad"), {
      tone: "danger",
      description: t("bankTokenHint"),
      action: setAct,
    });
  const bad = st0 === "unreachable";
  const tid = bad ? "payment-bank-unreachable" : "payment-bank-waiting";
  return (
    <Row gap="$xs" {...ctr} testID={tid}>
      {!bad && <UI.Spinner color="$colorMuted" />}
      {muted(t(bad ? "bankUnreach" : "waiting"), { variant: "caption" })}
    </Row>
  );
}
function BitcoinLeg({ payment }: { payment: D.Payment }) {
  const { payments } = A.useAppServices();
  const mode = A.useLive((l) => l.bitcoinQrMode, undefined) ?? "universal";
  const [fail, setFail] = useState<A.BitcoinRequestFailure | null>(null);
  const [att, setAtt] = useState(0);
  const [copied, setCopied] = useState(false);
  const missing = payment.bitcoin?.quoteId == null;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    void payments.requestBitcoin(payment.id).then((r) => live && setFail(r));
    return () => void (live = false);
  }, [payments, missing, att, payment.id]);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(id);
  }, [copied]);
  const err = missing ? fail : null;
  if (err?.reason === "below-minimum")
    return ntc(t("btcMin", F.czk(err.minimumCzk)), {
      description: t("btcMinHint"),
    });
  if (err) {
    const title = t(
      err.reason === "rate-unavailable" ? "rateUnavail" : "mintUnreach",
    );
    const onPress = () => {
      setFail(null);
      setAtt((c) => c + 1);
    };
    return ntc(title, {
      tone: "danger",
      description: t("unavailHint"),
      action: { label: t("retry"), onPress },
    });
  }
  const leg = payment.bitcoin;
  if (!leg?.invoice)
    return (
      <Stack
        {...ctr}
        justifyContent="center"
        gap="$md"
        minHeight="$device"
        testID="payment-bitcoin-preparing"
      >
        <UI.Spinner size="lg" />
        {muted(t("preparing"))}
      </Stack>
    );
  const amount = F.czkV(payment.amountCzk);
  const payload =
    mode === "lightning"
      ? leg.invoice
      : mode === "cashu"
        ? leg.paymentRequest
        : D.buildBitcoinPaymentUri(leg.invoice, leg.paymentRequest);
  const doCopy = () =>
    void P.copyText(payload).then((ok) => ok && setCopied(true));
  const stPill = copied
    ? pill(t("copied"), undefined, {
        leading: <UI.Icon name="Check" size="sm" color="$accentText" />,
      })
    : pill(t("waiting"), "warning", {
        testID: "payment-waiting",
        leading: <UI.Spinner color="$warningText" />,
      });
  return (
    <>
      {/* Uppercase lightning invoice fits QR alphanumeric mode. */}
      <UI.QRCode
        testID="payment-bitcoin-qr"
        accessibilityLabel={t("payBtcQr", copy.czkAmount(amount))}
        value={mode === "lightning" ? payload.toUpperCase() : payload}
      />
      {cst(
        "$md",
        amt(amount, t("czk"), "md"),
        <Row justifyContent="center" flexWrap="wrap" gap="$sm">
          {stPill}
          {ghost(t("copyLink"), doCopy, "payment-copy", {
            size: "sm",
            icon: "Copy",
          })}
        </Row>,
      )}
    </>
  );
}
function HistoryScreen() {
  const { hideHistory, payments } = A.useAppServices();
  const recs = A.useLive((l) => l.records, null);
  const entries = useMemo(
    () => (recs ? D.historyEntries(recs.payments, recs.directTransfers) : []),
    [recs],
  );
  const [selId, setSelId] = useState<string | null>(null);
  const [hideId, setHideId] = useState<TransactionId | null>(null);
  const [nowSec] = useState(nowSeconds);
  const sel = entries.find((e) => e.id === selId);
  const renderDetail = (entry: D.HistoryEntry) => {
    const p = entry.kind === "payment" ? entry.payment : null;
    const tr = entry.kind === "direct" ? entry.transfer : null;
    const czk = tr ? D.directTransferCzk(tr) : null;
    const sats = tr ? copy.satAmount(F.whole(tr.sats)) : "";
    const approx = czk === null ? undefined : copy.approxCzk(F.czkV(czk));
    const base =
      p?.tipCzk != null ? D.CzkAmount.make(p.amountCzk - p.tipCzk) : null;
    const list: readonly RowItem[] = p
      ? [
          base !== null && [t("amount"), F.czk(base)],
          p.tipCzk !== null && [t("tip"), F.czk(p.tipCzk)],
          p.tipCzk !== null && [t("total"), F.czk(p.amountCzk)],
          p.method !== null && [t("method"), copy.methods[p.method]],
          p.bitcoin !== null &&
            p.method !== "bank" && [
              t("inBitcoin"),
              copy.satAmount(F.whole(p.bitcoin.sats)),
            ],
          [t("payVs"), p.vs],
          [t("created"), F.fmtDT(p.createdAtSec)],
          p.paidAtSec !== null && [t("paid"), F.fmtDT(p.paidAtSec)],
        ]
      : tr
        ? [
            tr.note !== null && [t("note"), tr.note],
            [t("amount"), approx ? `${sats} · ${approx}` : sats],
            [t("receivedAt"), F.fmtDT(tr.receivedAtSec)],
          ]
        : [];
    const payer = p ? p.payerPubkey : tr!.payerPubkey;
    const val = p ? F.czkV(p.amountCzk) : F.whole(tr!.sats);
    const stP = pill(
      p ? copy.statuses[p.status] : t("direct"),
      p ? statusTones[p.status] : "accent",
    );
    const pend =
      p?.status === "pending" &&
      st(
        "$sm",
        btn(t("showQr"), go(R.paymentRoute(p.id)), "history-show-qr", {
          icon: "QrCode",
        }),
        ghost(
          t("payCancel"),
          () => void payments.cancel(p.id),
          "history-cancel",
          { icon: "X" },
        ),
      );
    return (
      <Stack
        gap="$lg"
        paddingTop="$sm"
        testID={p ? "payment-detail" : "direct-transfer-detail"}
      >
        {cst(
          "$sm",
          amt(val, p ? t("czk") : copy.sat, "md", approx),
          <Row justifyContent="center">{stP}</Row>,
        )}
        {payer && <Payer pubkey={payer} />}
        {rows(list)}
        {pend}
      </Stack>
    );
  };
  const doHide = () => {
    if (hideId !== null) void hideHistory(hideId);
    setHideId(null);
  };
  const askHide = (id: TransactionId) => () => {
    setSelId(null);
    setHideId(id);
  };
  const payRow = (p: D.Payment) => {
    const desc = [
      F.fmtTime(p.createdAtSec),
      p.method === null ? t("qrShown") : copy.methods[p.method],
      ...(p.tipCzk === null ? [] : [t("tipped", F.czk(p.tipCzk))]),
    ].join(" · ");
    const tr = pill(copy.statuses[p.status], statusTones[p.status], {
      size: "sm",
    });
    return (
      <ListRow
        key={p.id}
        testID={`payment-row-${p.id}`}
        icon={p.method === null ? "QrCode" : methodIcons[p.method]}
        title={F.czk(p.amountCzk)}
        description={desc}
        trailing={tr}
        chevron={false}
        onPress={() => setSelId(p.id)}
      />
    );
  };
  const dayList = D.groupByDay(entries).map((day) => (
    <Stack key={day.startSec} gap="$xs">
      <Row justifyContent="space-between" paddingVertical="$sm">
        <Text eyebrow role="heading">
          {dayLabel(day.startSec, nowSec)}
        </Text>
        <Text
          variant="caption"
          color="$colorMuted"
          fontVariant={["tabular-nums"]}
        >
          {t("dayTotal", F.czk(day.paidTotal))}
        </Text>
      </Row>
      <UI.Card paddingVertical="$sm" gap="$none">
        {day.entries.map((e) =>
          e.kind === "payment" ? (
            payRow(e.payment)
          ) : (
            <DirectRow
              key={e.id}
              transfer={e.transfer}
              onPress={() => setSelId(e.id)}
            />
          ),
        )}
      </UI.Card>
    </Stack>
  ));
  const hideB =
    sel &&
    D.canHideFromHistory(sel) &&
    ghost(t("hide"), askHide(sel.id), "history-hide", { icon: "Trash2" });
  return (
    <Page title={copy.sections.history} testID="history-screen">
      {!entries.length
        ? empty("History", "histEmpty", "histEmptyDesc")
        : dayList}
      <UI.Sheet
        open={sel !== undefined}
        onOpenChange={(o) => !o && setSelId(null)}
        title={t("histDetail")}
      >
        {sel && st("$lg", renderDetail(sel), hideB)}
      </UI.Sheet>
      {hideId !== null &&
        confirmDlg(
          () => setHideId(null),
          t("hide"),
          t("hideDesc"),
          t("hide"),
          doHide,
        )}
    </Page>
  );
}
function DirectRow(p: { transfer: D.DirectTransfer; onPress: () => void }) {
  const tr = p.transfer;
  const payer =
    A.usePayerProfile(tr.payerPubkey)?.name ?? F.shortNpub(tr.payerPubkey);
  const czk = D.directTransferCzk(tr);
  const sats = copy.satAmount(F.whole(tr.sats));
  return (
    <ListRow
      testID={`direct-row-${tr.id}`}
      icon="HandCoins"
      title={czk === null ? sats : F.czk(czk)}
      meta={czk === null ? undefined : sats}
      description={[F.fmtTime(tr.receivedAtSec), t("direct"), payer].join(
        " · ",
      )}
      chevron={false}
      onPress={p.onPress}
    />
  );
}
function Payer({ pubkey }: { pubkey: Pubkey }) {
  const prof = A.usePayerProfile(pubkey);
  const name = prof?.name ?? F.shortNpub(pubkey);
  return (
    <Row justifyContent="center" gap="$sm" testID="payment-payer">
      {av(name, prof?.picture, { size: "sm", raised: true })}
      <Text color="$colorSubtle">{t("payFrom", name)}</Text>
    </Row>
  );
}
function ContactField(p: {
  id: string;
  value: string;
  onChange: (text: string) => void;
  state: ContactState;
  label?: string;
  placeholder?: string;
  hint?: string | undefined;
  error: string | undefined;
  trailing?: Node;
}) {
  const c = p.state.kind === "resolved" ? p.state.contact : null;
  const prof = A.usePayerProfile(c?.pubkey ?? null);
  const name = prof?.name ?? c?.address ?? (c ? F.shortNpub(c.pubkey) : "");
  const input = fld(p.id, p.label ?? t("contactLabel"), p.value, p.onChange, {
    ...noAuto,
    placeholder: p.placeholder ?? t("contactPh"),
    hint: p.hint,
    error: p.error,
    trailing:
      p.state.kind === "resolving" ? <UI.Spinner size="sm" /> : p.trailing,
  });
  const card = c && (
    <Row gap="$md" {...ctr} testID={`${p.id}-resolved`}>
      {av(name, prof?.picture, { icon: prof?.name ? undefined : "User" })}
      <Stack gap="$none" flexShrink={1}>
        <Text variant="label">{name}</Text>
        {prof?.name && c.address && muted(c.address)}
      </Stack>
    </Row>
  );
  return st("$sm", input, card);
}
function QrScanner({ onScan }: { onScan: (text: string) => boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cbRef = useRef(onScan);
  const [bad, setBad] = useState(false);
  useEffect(() => void (cbRef.current = onScan));
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let stop: (() => void) | null = null;
    let dead = false;
    P.startQrScanner(v, (s) => cbRef.current(s)).then(
      (fn) => (dead ? fn() : (stop = fn)),
      () => !dead && setBad(true),
    );
    return () => {
      dead = true;
      stop?.();
    };
  }, []);
  return bad ? (
    warnN(t("wdScanErr"))
  ) : (
    <UI.MediaFrame accessibilityLabel={t("wdScanner")} aspectRatio={1}>
      <UI.CameraPreview videoRef={videoRef} />
    </UI.MediaFrame>
  );
}
const netCzk = (czk: D.CzkAmount, owed: D.CzkAmount) => {
  const w = Math.round((czk - owed) / 100);
  return w < 0 ? `-${F.whole(-w)}` : F.whole(w);
};
function WalletScreen({ shop }: { shop: D.ShopProfile }) {
  const balances = A.useLive((l) => l.balances, null);
  const rate = A.useCzkRate();
  const pledge = A.usePledgeStatus();
  const pName =
    A.usePayerProfile(pledge?.pledge.pubkey ?? null)?.name ??
    pledge?.pledge.address ??
    (pledge ? F.shortNpub(pledge.pledge.pubkey) : "");
  const [sheet, setSheet] = useState<"wd" | "cash" | null>(null);
  const [showSats, setShowSats] = useState(false);
  const total = balances?.total ?? 0;
  const czkPerBtc = rate ?? null;
  const czk = showSats ? null : czkPerBtc;
  const val =
    czk === null
      ? F.whole(total)
      : netCzk(
          D.satsToCzk(total, czk),
          pledge?.remainingCzk ?? D.CzkAmount.make(0),
        );
  const bal = amt(
    val,
    czk === null ? copy.sat : t("czk"),
    undefined,
    rate === null ? t("walletNoRate") : undefined,
  );
  const cashLbl = pledge
    ? t("pledgeBtn", pName, F.czkWV(pledge.remainingCzk))
    : t("cash");
  const close = () => setSheet(null);
  return (
    <Page title={copy.sections.wallet} testID="wallet-screen">
      <Stack {...ctr} paddingVertical="$xxl">
        {czkPerBtc === null ? (
          bal
        ) : (
          <UI.Pressable
            testID="wallet-balance"
            tooltip={t("switchUnit")}
            alignSelf="center"
            onPress={() => setShowSats((c) => !c)}
          >
            {bal}
          </UI.Pressable>
        )}
      </Stack>
      {btnLg(t("withdrawBtn"), () => setSheet("wd"), "wallet-withdraw", {
        icon: "ArrowUpRight",
        disabled: (balances?.spendable ?? 0) === 0,
      })}
      {btnLg(cashLbl, () => setSheet("cash"), "wallet-cash", {
        variant: "secondary",
        icon: pledge ? "HandCoins" : "Banknote",
      })}
      {sheet === "wd" && (
        <WithdrawSheet
          onClose={close}
          spendable={balances?.spendable ?? 0}
          czkPerBtc={czkPerBtc}
        />
      )}
      {sheet === "cash" && (
        <CashSheet
          onClose={close}
          shopName={shop.name}
          sats={total}
          czkPerBtc={czkPerBtc}
          current={pledge}
        />
      )}
    </Page>
  );
}
type WdStep =
  | { kind: "form" }
  | { kind: "review"; quote: A.WithdrawalQuote }
  | { kind: "done"; outcome: A.WithdrawalOutcome };
const recipientOf = (x: D.WithdrawTarget) =>
  x.kind === "cashu_chat"
    ? (x.address ?? F.shorten(x.npub, 24))
    : x.kind === "lightning_invoice"
      ? F.shorten(x.invoice, 24)
      : x.target;
function WithdrawSheet(p: {
  onClose: () => void;
  spendable: number;
  czkPerBtc: number | null;
}) {
  const { withdrawals } = A.useAppServices();
  const [step, setStep] = useState<WdStep>({ kind: "form" });
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [failure, setFailure] = useState<A.WithdrawFailure | null>(null);
  const [busy, run] = useBusy();
  const lookup = useContactLookup(needsLookup(target) ? target : "");
  const sats = (v: number) => copy.satAmount(F.whole(v));
  const withCzk = (v: number) =>
    p.czkPerBtc === null
      ? sats(v)
      : `${sats(v)} (${copy.approxCzk(F.czkV(D.satsToCzk(v, p.czkPerBtc)))})`;
  const back = () => {
    setFailure(null);
    setStep({ kind: "form" });
  };
  let body;
  if (step.kind === "form") {
    const text = target.trim();
    const c = D.parseContactInput(text);
    const chat = (
      pubkey: Pubkey,
      address?: string | null,
    ): D.WithdrawTarget => ({
      kind: "cashu_chat",
      pubkey,
      npub: encodeNpub(pubkey),
      address: address ?? undefined,
    });
    let parsed: D.WithdrawTarget | null = null;
    let resolving = false;
    let lookupErr: string | undefined;
    if (c?.kind === "pubkey") parsed = chat(c.pubkey);
    else if (needsLookup(text)) {
      if (lookup.kind === "resolved")
        parsed = chat(lookup.contact.pubkey, lookup.contact.address);
      else if (lookup.kind === "failed")
        lookupErr = contactErr(lookup.failure, lookup.address);
      else resolving = true;
    } else parsed = D.parseWithdrawTarget(text);
    const inv = parsed?.kind === "lightning_invoice" ? parsed : null;
    const editable = !inv;
    const typed = amount.trim() === "" ? undefined : D.parseSats(amount);
    const badAmt = editable && typed === null;
    const amtSats = inv ? inv.amountSats : (typed ?? undefined);
    const tErr =
      lookupErr ??
      (!parsed && submitted && !resolving ? t("wdTargetErr") : undefined);
    const fState: ContactState =
      parsed?.kind === "cashu_chat"
        ? {
            kind: "resolved",
            contact: { pubkey: parsed.pubkey, address: parsed.address ?? null },
          }
        : lookup;
    const avail = t("wdAvail", F.whole(p.spendable));
    const amtHint =
      amtSats === undefined
        ? `${t("wdWhole")} · ${avail}`
        : p.czkPerBtc === null
          ? avail
          : t(
              "wdAmtHint",
              F.czkV(D.satsToCzk(amtSats, p.czkPerBtc)),
              F.whole(p.spendable),
            );
    const review = () =>
      void run(async () => {
        setSubmitted(true);
        setFailure(null);
        if (!parsed || badAmt) return;
        const q = await withdrawals.quote(parsed, { amountSats: amtSats });
        if (Result.isFailure(q)) setFailure(q.failure);
        else setStep({ kind: "review", quote: q.success });
      });
    const paste = () =>
      void P.pasteText().then((x) => x !== null && setTarget(x.trim()));
    const onScan = (txt: string) => {
      if (!D.parseContactInput(txt) && !D.parseWithdrawTarget(txt))
        return false;
      setTarget(txt);
      setScanning(false);
      return true;
    };
    const scanB = ib(
      scanning ? "X" : "ScanLine",
      t(scanning ? "close" : "wdScan"),
      () => setScanning((s) => !s),
      { testID: "withdraw-scan" },
    );
    const trail = (
      <Row gap="$xs">
        {ib("ClipboardPaste", t("paste"), paste)}
        {scanB}
      </Row>
    );
    const amtFld =
      editable &&
      fld("withdraw-amount", t("amount"), amount, setAmount, {
        placeholder: F.whole(p.spendable),
        inputMode: "numeric",
        trailing: copy.sat,
        error: badAmt ? t("wdAmtErr") : undefined,
        hint: amtHint,
      });
    body = box(
      "withdraw-form",
      scanning && <QrScanner onScan={onScan} />,
      <ContactField
        id="withdraw-target"
        label={t("payRecipient")}
        placeholder={t("wdTargetPh")}
        value={target}
        onChange={setTarget}
        state={fState}
        hint={inv ? t("wdInvAmt", F.whole(inv.amountSats)) : undefined}
        error={tErr}
        trailing={trail}
      />,
      amtFld,
      btn(t("wdReview"), review, "withdraw-review", { loading: busy }),
    );
  } else if (step.kind === "review") {
    const { quote } = step;
    const submit = () =>
      void run(async () => {
        setFailure(null);
        const res = await withdrawals.execute(quote);
        if (Result.isFailure(res)) setFailure(res.failure);
        else setStep({ kind: "done", outcome: res.success });
      });
    const icon = quote.target.kind === "cashu_chat" ? "Send" : "Zap";
    body = box(
      "withdraw-review-step",
      <UI.Card {...soft}>
        {rows([
          [t("to"), recipientOf(quote.target)],
          [t("wdReceives"), withCzk(quote.amountSats)],
          [t("wdFee"), sats(quote.feeSats)],
          [t("wdTotal"), sats(quote.totalSats)],
        ])}
      </UI.Card>,
      st(
        "$sm",
        btn(t("send"), submit, "withdraw-submit", { icon, loading: busy }),
        ghost(t("back"), back, undefined, { disabled: busy }),
      ),
    );
  } else {
    const { status, withdrawal } = step.outcome;
    const linky = withdrawal.kind === "cashu_chat";
    const ok = status === "done" || linky;
    const amtS = F.whole(withdrawal.amountSats);
    const desc = ok
      ? t(linky ? "wdLinkyDetail" : "wdSentDetail", amtS)
      : t("wdPendingDetail");
    body = doneBox(
      "withdraw-done",
      t(ok ? "wdSentTitle" : "wdPendingTitle"),
      "withdraw-close",
      p.onClose,
      {
        tone: ok ? "accent" : "warning",
        description: desc,
      },
    );
  }
  return (
    <UI.Sheet open onOpenChange={(n) => !n && p.onClose()} title={t("wdTitle")}>
      <Stack gap="$lg" paddingTop="$sm" testID="withdraw-sheet">
        {failure && errN(copy.wdFailures[failure])}
        {body}
      </Stack>
    </UI.Sheet>
  );
}
type CashStep =
  | { kind: "form" }
  | { kind: "offer"; contact: A.ResolvedContact; amountCzk: D.CzkAmount }
  | { kind: "requested" }
  | { kind: "pledged"; pledge: D.Pledge };
function CashSheet(p: {
  onClose: () => void;
  shopName: string | null;
  sats: number;
  czkPerBtc: number | null;
  current: { pledge: D.Pledge; remainingCzk: D.CzkAmount } | null;
}) {
  const { sendCashRequest, pledges } = A.useAppServices();
  const ws = A.useLive((l) => l.records, null)?.withdrawals ?? [];
  const [step, setStep] = useState<CashStep>({ kind: "form" });
  const [contact, setContact] = useState("hynek@linky.fit");
  const [amount, setAmount] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState<"request" | "pledge" | null>(null);
  const [busy, run] = useBusy();
  const cState = useContactLookup(contact);
  const peer =
    step.kind === "pledged"
      ? step.pledge
      : p.current
        ? p.current.pledge
        : step.kind === "offer"
          ? step.contact
          : null;
  const peerName =
    A.usePayerProfile(peer?.pubkey ?? null)?.name ??
    peer?.address ??
    (peer
      ? step.kind === "offer"
        ? peer.pubkey
        : F.shortNpub(peer.pubkey)
      : "");
  const availCzk =
    p.czkPerBtc === null ? null : D.satsToCzk(p.sats, p.czkPerBtc);
  const back = () => {
    setFailed(null);
    setStep({ kind: "form" });
  };
  let body;
  if (p.current && step.kind !== "pledged") {
    const { pledge, remainingCzk } = p.current;
    body = box(
      "pledge-status",
      <UI.Card {...soft}>
        {rows([
          [t("to"), peerName],
          [t("pledge"), F.czkW(pledge.amountCzk)],
          [t("repaid"), F.czkW(D.pledgeRepaidCzk(pledge, ws))],
          [t("remaining"), F.czkW(remainingCzk)],
        ])}
      </UI.Card>,
      remainingCzk === 0 && ntc(t("settling"), { tone: "info" }),
      btn(t("close"), p.onClose, "pledge-close"),
    );
  } else if (step.kind === "form") {
    const parsed = D.parseCzkInput(amount);
    const amountCzk = parsed !== null && parsed <= D.MAX_AMOUNT ? parsed : null;
    const rc = cState.kind === "resolved" ? cState.contact : null;
    const cErr =
      cState.kind === "failed"
        ? contactErr(cState.failure, cState.address)
        : cState.kind === "idle" && submitted
          ? t("contactInvalid")
          : undefined;
    const aErr =
      !amountCzk && (submitted || amount.trim() !== "")
        ? t("cashAmtInvalid")
        : undefined;
    const cont = () =>
      void run(async () => {
        setSubmitted(true);
        setFailed(null);
        if (!rc || !amountCzk || availCzk === null) return;
        if (availCzk < amountCzk)
          return setStep({ kind: "offer", contact: rc, amountCzk });
        try {
          await sendCashRequest(
            rc.pubkey,
            D.exchangeRequestMessage(p.shopName, amountCzk),
          );
          setStep({ kind: "requested" });
        } catch (e) {
          console.warn("[fazole] exchange request not sent", e);
          setFailed("request");
        }
      });
    const topN =
      failed === "request"
        ? errN(t("cashReqFailed"))
        : availCzk === null
          ? warnN(t("walletNoRate"))
          : null;
    const dis = cState.kind === "resolving" || availCzk === null;
    body = box(
      "cash-form",
      topN,
      <ContactField
        id="cash-contact"
        value={contact}
        onChange={setContact}
        state={cState}
        error={cErr}
      />,
      fld("cash-amount", t("amount"), amount, setAmount, {
        placeholder: "100",
        inputMode: "decimal",
        trailing: t("czk"),
        error: aErr,
      }),
      btn(t("cont"), cont, "cash-continue", { loading: busy, disabled: dis }),
    );
  } else if (step.kind === "offer") {
    const { contact: rc, amountCzk } = step;
    const create = () =>
      void run(async () => {
        setFailed(null);
        try {
          setStep({
            kind: "pledged",
            pledge: await pledges.open(rc, amountCzk),
          });
        } catch (e) {
          console.warn("[fazole] pledge not opened", e);
          setFailed("pledge");
        }
      });
    const desc =
      availCzk === null
        ? t("cashOfferNoAvail", peerName)
        : t("cashOfferSomeAvail", peerName, F.czkW(availCzk));
    body = box(
      "cash-offer",
      failed === "pledge" && errN(t("pledgeFailed")),
      ntc(t("cashOfferTitle", F.czkW(amountCzk), peerName), {
        tone: "info",
        description: desc,
        icon: "HandCoins",
      }),
      st(
        "$sm",
        btn(t("createPledge"), create, "cash-create-pledge", {
          icon: "HandCoins",
          loading: busy,
        }),
        ghost(t("back"), back, undefined, { disabled: busy }),
      ),
    );
  } else if (step.kind === "requested") {
    body = doneBox(
      "cash-requested",
      t("cashRequested"),
      "cash-close",
      p.onClose,
    );
  } else {
    const title = t(
      "pledgeOpenedTitle",
      F.czkW(step.pledge.amountCzk),
      peerName,
    );
    body = doneBox("pledge-done", title, "pledge-close", p.onClose, {
      description: t("pledgeOpenedDetail"),
    });
  }
  const title = t(p.current || step.kind !== "form" ? "pledge" : "cash");
  return (
    <UI.Sheet open onOpenChange={(n) => !n && p.onClose()} title={title}>
      <Stack gap="$lg" paddingTop="$sm" testID="cash-sheet">
        {body}
      </Stack>
    </UI.Sheet>
  );
}
type OpenDialog =
  | "shop"
  | "moneta"
  | "bitcoinQr"
  | "mint"
  | "seed"
  | "reset"
  | "language";
function SettingsScreen({ shop }: { shop: D.ShopProfile }) {
  const device = A.useDevice();
  const { config, saveOfferTips, saveBitcoinQrMode } = A.useAppServices();
  const offerTips = A.useLive((l) => l.offerTips, undefined) ?? true;
  const btcMode = A.useLive((l) => l.bitcoinQrMode, undefined) ?? "universal";
  const mintUrl = A.useLive((l) => l.mintUrl, undefined) ?? config.mintUrl;
  const unread = A.useLive((l) => l.supportChat, null)?.unread ?? false;
  const conn = A.useLive((l) => l.moneta, undefined) ?? null;
  const monetaOn = conn !== null && conn.iban === shop.iban;
  const [dlg, setDlg] = useState<OpenDialog | null>(null);
  const close = () => setDlg(null);
  const row = (
    id: string,
    icon: UI.IconName,
    k: F.CopyKey,
    to: OpenDialog,
    val?: string,
    dest?: boolean,
  ) => (
    <ListRow
      testID={`settings-${id}`}
      icon={icon}
      title={t(k)}
      value={val}
      destructive={dest}
      onPress={() => setDlg(to)}
    />
  );
  const onShopSaved = (ed: D.ShopProfile) =>
    setDlg(
      ed.iban && D.isMonetaIban(ed.iban) && conn?.iban !== ed.iban
        ? "moneta"
        : null,
    );
  const monVal = t(monetaOn ? "setMonetaOn" : "setMonetaOff");
  const qrVal = copy.bitcoinQrModes[btcMode];
  const langVal = P.LANGUAGE_NAMES[P.language];
  const tipsSw = (
    <UI.Switch
      accessibilityLabel={t("setTips")}
      value={offerTips}
      onValueChange={(v) => void saveOfferTips(v)}
    />
  );
  const dot = unread ? (
    <UI.StatusDot tone="accent" accessibilityLabel={t("setUnread")} />
  ) : undefined;
  const qrList = D.BITCOIN_QR_MODES.map((m) =>
    choiceRow(`bitcoin-qr-${m}`, copy.bitcoinQrModes[m], m === btcMode, () => {
      void saveBitcoinQrMode(m);
      close();
    }),
  );
  return (
    <Page title={copy.sections.settings} testID="settings-screen">
      {grp(
        t("setShop"),
        <ListRow
          testID="settings-shop"
          leading={shopAv(shop)}
          title={shop.name ?? t("setShopUnnamed")}
          description={shop.iban ? D.formatCzechIban(shop.iban) : undefined}
          onPress={() => setDlg("shop")}
        />,
        shop.iban !== null &&
          D.isMonetaIban(shop.iban) &&
          row("moneta", "ShieldCheck", "setMoneta", "moneta", monVal),
        <ListRow
          testID="settings-tips"
          icon="HandCoins"
          title={t("setTips")}
          chevron={false}
          trailing={tipsSw}
        />,
        row("bitcoin-qr", "QrCode", "setBtcQr", "bitcoinQr", qrVal),
        row("mint", "Bitcoin", "setMint", "mint", hostOf(mintUrl)),
      )}
      {grp(
        t("setHelp"),
        <ListRow
          testID="settings-support"
          icon="MessageCircle"
          title={t("setSupport")}
          trailing={dot}
          onPress={go("support")}
        />,
      )}
      {grp(
        t("setAbout"),
        row("language", "Languages", "setLang", "language", langVal),
      )}
      {grp(
        t("setSecurity"),
        row("seed", "KeyRound", "restoreField", "seed"),
        row("reset", "Trash2", "setReset", "reset", undefined, true),
      )}
      {muted(ver, {
        testID: "settings-version",
        variant: "caption",
        textAlign: "center",
      })}
      {dlg === "shop" && (
        <EditShopDialog shop={shop} onClose={close} onSaved={onShopSaved} />
      )}
      {dlg === "moneta" && (
        <MonetaDialog
          shop={shop}
          connection={monetaOn ? conn : null}
          onClose={close}
        />
      )}
      {dlg === "bitcoinQr" &&
        dlgBox(t("setBtcQr"), close, "bitcoin-qr-dialog", qrList)}
      {dlg === "mint" && <MintDialog mintUrl={mintUrl} onClose={close} />}
      {dlg === "seed" &&
        dlgBox(
          t("restoreField"),
          close,
          "seed-dialog",
          <RecoverySeed shopName={shop.name} />,
        )}
      {dlg === "language" && langDlg(close)}
      {dlg === "reset" &&
        confirmDlg(
          close,
          t("setResetTitle"),
          t("setResetDesc"),
          t("setResetBtn"),
          device.resetDevice,
        )}
    </Page>
  );
}
function MintDialog(p: { mintUrl: string; onClose: () => void }) {
  const { config, saveMintUrl } = A.useAppServices();
  const bal = A.useLive((l) => l.balances, null);
  const [addr, setAddr] = useState("");
  const [bad, setBad] = useState(false);
  const funded =
    bal?.perMint.filter((x) => x.amount > 0).map((x) => x.mint) ?? [];
  const satsAt = (m: string) =>
    bal?.perMint.find((x) => x.mint === m)?.amount ?? 0;
  const pick = (m: string) => {
    void saveMintUrl(m);
    p.onClose();
  };
  const add = () => {
    const m = D.parseMintUrlInput(addr);
    if (m === null) setBad(true);
    else pick(m);
  };
  const mints = D.offeredMints({
    defaultMintUrl: config.mintUrl,
    selectedMintUrl: p.mintUrl,
    fundedMints: funded,
  });
  const onCh = (v: string) => {
    setAddr(v);
    setBad(false);
  };
  return dlgBox(
    t("setMint"),
    p.onClose,
    "mint-dialog",
    <>
      {mints.map((m) => (
        <ListRow
          key={m}
          testID={`mint-row-${hostOf(m)}`}
          title={hostOf(m)}
          value={satsAt(m) > 0 ? `${F.whole(satsAt(m))} sat` : undefined}
          selected={m === p.mintUrl}
          chevron={false}
          onPress={() => pick(m)}
        />
      ))}
      {fld("mint-url", t("setMintUrl"), addr, onCh, {
        ...noAuto,
        placeholder: "https://…",
        error: bad ? t("setMintErr") : undefined,
      })}
      {btn2(t("setMintAdd"), add, "mint-add", {
        icon: "CirclePlus",
        disabled: !addr.trim(),
      })}
    </>,
  );
}
function EditShopDialog(p: {
  shop: D.ShopProfile;
  onClose: () => void;
  onSaved: (shop: D.ShopProfile) => void;
}) {
  const { shop } = A.useAppServices();
  const form = useShopForm(p.shop);
  const [saving, run] = useBusy();
  const [pic, setPic] = useState(false);
  if (pic)
    return <ShopPictureDialog shop={p.shop} onClose={() => setPic(false)} />;
  const save = () =>
    void run(async () => {
      const ed = form.submit();
      if (!ed) return;
      try {
        await shop.save(ed);
        p.onSaved(ed);
      } catch (e) {
        console.warn("[fazole] shop not saved", e);
      }
    });
  return dlgBox(
    t("setShopEdit"),
    p.onClose,
    "shop-dialog",
    <>
      <ListRow
        testID="settings-picture"
        leading={shopAv(p.shop)}
        title={t("picTitle")}
        onPress={() => setPic(true)}
      />
      {form.fields}
    </>,
    { actions: btn(t("save"), save, "shop-save", { loading: saving }) },
  );
}
function ShopPictureDialog(p: { shop: D.ShopProfile; onClose: () => void }) {
  const { shop } = A.useAppServices();
  const [crop, setCrop] = useState<{
    img: P.PickedImage;
    center: UI.ImageCropCenter;
    zoom: number;
  } | null>(null);
  const [saving, run] = useBusy();
  const [err, setErr] = useState<string | null>(null);
  const img = crop?.img ?? null;
  useEffect(() => (img ? () => P.releaseImage(img) : undefined), [img]);
  const apply = (pic: () => Promise<A.ImageFile | null>) =>
    void run(async () => {
      setErr(null);
      try {
        await shop.setPicture(await pic());
        p.onClose();
      } catch (e) {
        console.warn("[fazole] shop picture not saved", e);
        setErr(t("picFailed"));
      }
    });
  const choose = () =>
    void P.pickImage().then(
      (i) => {
        if (!i) return;
        setErr(null);
        setCrop({
          img: i,
          center: { x: i.width / 2, y: i.height / 2 },
          zoom: 1,
        });
      },
      () => setErr(t("picNotImg")),
    );
  const savePic = () =>
    crop &&
    apply(() =>
      P.renderSquare(crop.img, { center: crop.center, zoom: crop.zoom }),
    );
  const remPic = () => apply(() => Promise.resolve(null));
  const actions = crop ? (
    <>
      {btn(t("save"), savePic, "shop-picture-save", { loading: saving })}
      {btn2(t("back"), () => setCrop(null), undefined, { disabled: saving })}
    </>
  ) : (
    <>
      {btn(
        t(p.shop.picture ? "picChange" : "picChoose"),
        choose,
        "shop-picture-choose",
      )}
      {p.shop.picture &&
        btn2(t("picRemove"), remPic, "shop-picture-remove", {
          loading: saving,
        })}
    </>
  );
  const onZoom = (zoom: number) =>
    setCrop((c) => {
      if (!c) return null;
      const sq = P.cropSquare(c.img.width, c.img.height, {
        center: c.center,
        zoom,
      });
      return {
        ...c,
        zoom,
        center: { x: sq.x + sq.side / 2, y: sq.y + sq.side / 2 },
      };
    });
  return dlgBox(
    t("picTitle"),
    () => !saving && p.onClose(),
    "shop-picture-dialog",
    <>
      {crop ? (
        <>
          <UI.ImageCropPreview
            uri={crop.img.url}
            accessibilityLabel={t("picTitle")}
            imageWidth={crop.img.width}
            imageHeight={crop.img.height}
            center={crop.center}
            zoom={crop.zoom}
            onCenterChange={(center) =>
              setCrop((c) => (c ? { ...c, center } : null))
            }
            disabled={saving}
          />
          <UI.SliderField
            label={t("picZoom")}
            value={crop.zoom}
            min={1}
            max={3}
            step={0.01}
            disabled={saving}
            onValueChange={onZoom}
          />
        </>
      ) : (
        <Stack {...ctr}>
          {av(p.shop.name ?? "", p.shop.picture, { icon: "Store", size: "lg" })}
        </Stack>
      )}
      {err && errN(err)}
    </>,
    { description: t(crop ? "picCropHelp" : "picDesc"), actions },
  );
}
function MonetaDialog(p: {
  shop: D.ShopProfile;
  connection: D.MonetaConnection | null;
  onClose: () => void;
}) {
  const { bankPayments } = A.useAppServices();
  const [tok, setTok] = useState("");
  const [busy, run] = useBusy();
  const [fail, setFail] = useState<A.ConnectFailure | null>(null);
  const acc = p.shop.iban ? D.formatCzechIban(p.shop.iban) : "";
  const ent = fail ? copy.monetaFailures[fail] : undefined;
  const connect = () =>
    void run(async () => {
      setFail(null);
      const r = await bankPayments.connect(tok);
      if (Result.isSuccess(r)) p.onClose();
      else setFail(r.failure);
    });
  const disc = () =>
    void run(async () => {
      await bankPayments.disconnect();
      p.onClose();
    });
  const actions = p.connection
    ? btn2(t("setMonetaDisconnect"), disc, "moneta-disconnect", {
        loading: busy,
      })
    : btn(t("setMonetaConnect"), connect, "moneta-connect", {
        loading: busy,
        disabled: !tok.trim(),
      });
  const onCh = (v: string) => {
    setTok(v);
    setFail(null);
  };
  return dlgBox(
    "MONETA API",
    p.onClose,
    "moneta-dialog",
    p.connection ? (
      <Text testID="moneta-connected">{t("setMonetaConnected", acc)}</Text>
    ) : (
      <>
        {muted(t("setMonetaDesc"))}
        {fld("moneta-token", "API token", tok, onCh, {
          ...noAuto,
          error: typeof ent === "function" ? ent(acc) : ent,
        })}
      </>
    ),
    { actions },
  );
}
type SeedFb = "copied" | "copyFailed" | "saved" | "unsupported" | "failed";
const seedNtc: Record<SeedFb, readonly [UI.Tone, string]> = {
  copied: ["accent", t("seedCopied")],
  copyFailed: ["danger", t("seedCopyErr")],
  saved: ["info", t("seedSaveReq")],
  unsupported: ["warning", t("seedSaveUnsup")],
  failed: ["danger", t("seedSaveErr")],
};
function RecoverySeed({ shopName }: { shopName: string | null }) {
  const { account } = A.useAppServices();
  const [vis, setVis] = useState(false);
  const [fb, setFb] = useState<SeedFb | null>(null);
  const words = account.recoverySeed.trim().split(/\s+/u);
  const fbNtc = fb ? seedNtc[fb] : null;
  const doCopy = () =>
    void P.copyText(account.recoverySeed).then((ok) =>
      setFb(ok ? "copied" : "copyFailed"),
    );
  const doSave = () =>
    void P.saveRecoverySeedToPasswordManager(account, shopName).then(setFb);
  const togB = btn2(
    t(vis ? "seedHide" : "seedShow"),
    () => setVis((c) => !c),
    "recovery-seed-toggle",
    {
      icon: vis ? "EyeOff" : "Eye",
    },
  );
  return st(
    "$lg",
    muted(t("seedDesc")),
    <UI.Card {...soft} testID="recovery-seed">
      <Text mono color="$colorStrong">
        {vis ? words.join(" ") : words.map(() => "•••••").join(" ")}
      </Text>
    </UI.Card>,
    st(
      "$sm",
      togB,
      btn2(t("seedCopy"), doCopy, undefined, { icon: "Copy" }),
      btn2(t("seedSave"), doSave, undefined, { icon: "ShieldCheck" }),
    ),
    fbNtc && ntc(fbNtc[1], { tone: fbNtc[0] }),
    warnN(t("seedWarn")),
  );
}

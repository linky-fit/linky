import { fetchFiatRates } from "@linky-fit/linkshu";
import {
  Amount,
  Button,
  Card,
  DeviceFrame,
  IconButton,
  Keypad,
  ListRow,
  Notice,
  OptionTile,
  PaymentBanner,
  Pill,
  Pressable,
  QRCode,
  Row,
  Screen,
  ScrollView,
  SegmentedControl,
  Stack,
  Switch,
  TabBar,
  Text,
  TextField,
  TopBar,
} from "@linky-fit/ui";
import type { IconName, NavItem } from "@linky-fit/ui";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { APP_VERSION, SHOP_NAME } from "../copy";
import type { StoryScreenKey } from "../copy";
import { useT } from "../locale";
import * as S from "./state";
import type { DemoPayment, WithdrawalKind } from "./state";

const FILL = { position: "absolute", inset: 0 } as const;
const FLEX = { flex: 1, gap: "$none", minHeight: 0 } as const;
const LIST = { paddingVertical: "$sm", gap: "$none" } as const;
const SEED_TEXT =
  "academic acid fortune ceramic deliver lunar marvel plunge hobo task spew cylinder teaspoon garlic dragon emerald width ruler senior evil";
const MASKED = SEED_TEXT.split(" ")
  .map(() => "•••••")
  .join(" ");
// Positive = percentage tip, negative = fixed haléře tip, 0 = no tip.
const TIPS = [5, 10, 15, 20, -2_000, -5_000, 0] as const;
const STORY_PAY = S.makePayment(25_000, null, {
  id: "story",
  vs: "4820130700",
  createdAt: new Date(0),
});
const DEF_TARGET = {
  linky: "npub1q8demo0majitel0kavarna0linky",
  lightning: "kavarna@example.com",
} as const;
const noop = () => {};

export function DemoProvider(p: { children: ReactNode }) {
  const [payments, setPayments] = useState<readonly DemoPayment[]>(() =>
    S.seedPayments(Date.now()),
  );
  const [withdrawn, setWithdrawn] = useState(5_000);
  const [offerTips, setOfferTips] = useState(true);
  const [czkPerBtc, setCzkPerBtc] = useState(2_000_000);

  useEffect(() => {
    void fetchFiatRates(AbortSignal.timeout(8_000))
      .then((r) => r && setCzkPerBtc(r.czkPerBtc))
      .catch(() => {});
  }, []);

  const upd = (id: string, fn: (x: DemoPayment) => DemoPayment) =>
    setPayments((list) => list.map((x) => (x.id === id ? fn(x) : x)));

  return (
    <S.DemoContext
      value={{
        payments,
        offerTips,
        czkPerBtc,
        balanceSats:
          payments.reduce((s, x) => s + (x.sats ?? 0), 0) - withdrawn,
        requestPayment: (amount, tip) => {
          const pay = S.makePayment(amount, tip);
          setPayments((list) => [pay, ...list]);
          return pay;
        },
        settle: (id, method) =>
          upd(id, (x) =>
            x.status !== "pending"
              ? x
              : {
                  ...x,
                  status: "paid",
                  method,
                  sats:
                    method === "bank"
                      ? null
                      : S.halereToSats(x.amountHalere, czkPerBtc),
                  paidAt: new Date(),
                },
          ),
        cancel: (id) =>
          upd(id, (x) =>
            x.status === "pending" ? { ...x, status: "cancelled" } : x,
          ),
        withdraw: (sats) => setWithdrawn((w) => w + sats),
        setOfferTips,
      }}
    >
      {p.children}
    </S.DemoContext>
  );
}

export function PhoneFrame(p: {
  accessibilityLabel: string;
  maxWidth: number;
  children: ReactNode;
}) {
  const [scale, setScale] = useState(0);
  return (
    <DeviceFrame
      role="group"
      aria-label={p.accessibilityLabel}
      width="100%"
      maxWidth={p.maxWidth}
      alignSelf="center"
      borderWidth={0}
    >
      <Stack
        {...FILL}
        onLayout={(e) => setScale(e.nativeEvent.layout.width / 390)}
      >
        <Stack
          position="absolute"
          top={0}
          left={0}
          width={390}
          height={844}
          scale={scale}
          transformOrigin="left top"
          gap="$none"
        >
          {p.children}
        </Stack>
      </Stack>
    </DeviceFrame>
  );
}

function DemoScreen(p: {
  title?: string;
  nav?: readonly ["back" | "close" | "menu", () => void];
  tabBar?: ReactNode;
  overlay?: ReactNode;
  scroll?: boolean;
  centered?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const [k, fn] = p.nav ?? [];
  const btn =
    k && fn ? (
      <IconButton
        icon={k === "back" ? "ArrowLeft" : k === "close" ? "X" : "Menu"}
        accessibilityLabel={t(k === "menu" ? "history" : k)}
        onPress={fn}
      />
    ) : undefined;
  return (
    <Stack {...FLEX} position="relative">
      <Stack {...FLEX} overflow="hidden">
        {(p.title || btn) && (
          <TopBar
            title={p.title}
            leading={k === "menu" ? undefined : btn}
            trailing={k === "menu" ? btn : undefined}
          />
        )}
        {p.scroll === false ? (
          p.children
        ) : (
          <ScrollView flex={1} contentContainerStyle={{ flexGrow: 1 }}>
            <Screen
              justifyContent={p.centered ? "center" : "flex-start"}
              gap="$xl"
            >
              {p.children}
            </Screen>
          </ScrollView>
        )}
      </Stack>
      {p.tabBar}
      {p.overlay}
    </Stack>
  );
}

function DemoSheet(p: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const t = useT();
  if (!p.open) return null;
  return (
    <Stack
      {...FILL}
      zIndex="$overlay"
      justifyContent="flex-end"
      paddingTop="$huge"
    >
      <Pressable
        {...FILL}
        backgroundColor="$scrim"
        aria-hidden
        tabIndex={-1}
        onPress={p.onClose}
      />
      <Card
        role="dialog"
        aria-label={p.title}
        position="relative"
        maxHeight="100%"
        gap="$md"
        padding="$xl"
        borderRadius="$sheet"
      >
        <Row justifyContent="space-between">
          <Text flex={1} variant="label" color="$colorMuted">
            {p.title}
          </Text>
          <IconButton
            icon="X"
            size="sm"
            accessibilityLabel={t("close")}
            onPress={p.onClose}
          />
        </Row>
        <ScrollView flexShrink={1}>
          <Stack gap="$lg">{p.children}</Stack>
        </ScrollView>
      </Card>
    </Stack>
  );
}

const DetailRows = (p: { details: readonly (readonly [string, string])[] }) => (
  <Stack gap="$sm">
    {p.details.map(([l, v]) => (
      <Row key={l} justifyContent="space-between">
        <Text variant="label" fontWeight="$regular" color="$colorMuted">
          {l}
        </Text>
        <Text variant="label" textAlign="right" fontVariant={["tabular-nums"]}>
          {v}
        </Text>
      </Row>
    ))}
  </Stack>
);

function TerminalMock(p: {
  initialInput: string;
  banner?: ReactNode;
  onOpenPayment: (id: string) => void;
  onOpenSections: () => void;
}) {
  const t = useT();
  const { requestPayment, offerTips } = S.useDemo();
  const [input, setInput] = useState(p.initialInput);
  const [tipping, setTipping] = useState(false);
  const base = S.typedHalere(input);
  const open = (tip: number) =>
    p.onOpenPayment(requestPayment(base + tip, tip > 0 ? tip : null).id);

  if (tipping) {
    return (
      <DemoScreen centered nav={["back", () => setTipping(false)]}>
        <Stack alignItems="center" gap="$sm">
          <Text variant="heading" textAlign="center" role="heading">
            {t("tipTitle")}
          </Text>
          <Text color="$colorMuted">{`${t("amount")} ${S.czk(t, base)}`}</Text>
        </Stack>
        <Row flexWrap="wrap" gap="$md">
          {TIPS.map((n) => {
            const tip = n > 0 ? Math.round((base * n) / 100) : -n;
            const label =
              n > 0
                ? `${n} %`
                : n < 0
                  ? `+${-n / 100} ${t("czk")}`
                  : t("noTip");
            return (
              <OptionTile
                key={label}
                flexBasis="46%"
                flexGrow={1}
                minHeight="$row"
                label={label}
                onPress={() => open(tip)}
              >
                <Text variant="title" textAlign="center" color="$colorStrong">
                  {S.czk(t, base + tip)}
                </Text>
              </OptionTile>
            );
          })}
        </Row>
      </DemoScreen>
    );
  }
  return (
    <DemoScreen
      scroll={false}
      nav={["menu", p.onOpenSections]}
      overlay={p.banner}
    >
      <Stack flex={1} paddingHorizontal="$xl" paddingBottom="$xl" gap="$lg">
        <Stack flex={1} justifyContent="center" minHeight="$hero">
          <Amount value={S.formatTyped(input)} unit={t("czk")} size="xl" />
        </Stack>
        <Keypad
          accessibilityLabel={t("amount")}
          decimal
          labels={{ clear: t("clear"), decimal: ",", delete: t("del") }}
          onKeyPress={(k) => setInput((c) => S.pressKey(c, k))}
        />
        <Button
          icon="QrCode"
          minHeight="$controlLg"
          disabled={base === 0}
          onPress={() => (offerTips ? setTipping(true) : open(0))}
        >
          {t("confirm")}
        </Button>
      </Stack>
    </DemoScreen>
  );
}

function PaymentView(p: {
  payment: DemoPayment;
  onPaid: (pay: DemoPayment) => void;
  onClose: () => void;
  interactive?: boolean;
}) {
  const t = useT();
  const { czkPerBtc, settle, cancel } = S.useDemo();
  const [leg, setLeg] = useState<"bank" | "bitcoin">("bank");
  const [copied, setCopied] = useState(false);

  const bank = leg === "bank";
  const sats = S.halereToSats(p.payment.amountHalere, czkPerBtc);
  const qrVal = bank
    ? S.demoSpd(p.payment.amountHalere, p.payment.vs, SHOP_NAME)
    : S.demoBitcoinQr(sats, p.payment.id);
  return (
    <DemoScreen title={t("payment")} nav={["close", p.onClose]}>
      <SegmentedControl
        accessibilityLabel={t("method")}
        value={leg}
        onValueChange={(next) => {
          setLeg(next);
          setCopied(false);
        }}
        options={[
          { value: "bank", label: t("bank") },
          { value: "bitcoin", label: "Bitcoin" },
        ]}
      />
      <Stack alignItems="center" gap="$md">
        <QRCode
          badge={bank ? "Landmark" : undefined}
          accessibilityLabel={t(
            bank ? "bankQr" : "btcQr",
            S.czk(t, p.payment.amountHalere),
          )}
          value={qrVal}
        />
        <Amount
          value={S.formatCrowns(p.payment.amountHalere)}
          unit={t("czk")}
          caption={bank ? undefined : `${S.fmt(sats)} sat`}
          size="md"
        />
        {!bank && (
          <Row justifyContent="center" gap="$sm">
            <Pill tone="warning" label={t("waiting")} />
            <Button
              size="sm"
              variant="ghost"
              icon={copied ? "Check" : "Copy"}
              onPress={() => {
                void navigator.clipboard.writeText(qrVal).catch(noop);
                setCopied(true);
              }}
            >
              {t(copied ? "copied" : "copyLink")}
            </Button>
          </Row>
        )}
      </Stack>
      {bank && (
        <Card>
          <DetailRows
            details={[
              [t("vs"), p.payment.vs],
              [t("account"), S.DEMO_ACCOUNT.display],
              [t("recipient"), SHOP_NAME],
            ]}
          />
        </Card>
      )}
      <Stack gap="$sm">
        <Button
          icon="Check"
          minHeight="$controlLg"
          onPress={() => {
            if (!p.interactive) return;
            settle(p.payment.id, bank ? "bank" : "lightning");
            p.onPaid(p.payment);
          }}
        >
          {t("paid")}
        </Button>
        <Button
          variant="ghost"
          onPress={() => {
            if (p.interactive) cancel(p.payment.id);
            p.onClose();
          }}
        >
          {t("cancelPay")}
        </Button>
      </Stack>
    </DemoScreen>
  );
}

function HistoryMock(p: {
  tabBar: ReactNode;
  onOpenPayment: (id: string) => void;
}) {
  const t = useT();
  const { payments } = S.useDemo();
  const [selId, setSelId] = useState<string>();
  const sel = payments.find(({ id }) => id === selId);

  return (
    <DemoScreen
      title={t("history")}
      tabBar={p.tabBar}
      overlay={
        <DemoSheet
          open={sel !== undefined}
          onClose={() => setSelId(undefined)}
          title={t("detail")}
        >
          {sel && (
            <>
              <Stack alignItems="center" gap="$sm">
                <Amount
                  value={S.formatCrowns(sel.amountHalere)}
                  unit={t("czk")}
                  size="md"
                />
                <Pill tone={S.statusTones[sel.status]} label={t(sel.status)} />
                {sel.payer && (
                  <Text color="$colorSubtle">{t("paidFrom", sel.payer)}</Text>
                )}
              </Stack>
              <DetailRows details={S.paymentDetails(t, sel)} />
              {sel.status === "pending" && (
                <Button icon="QrCode" onPress={() => p.onOpenPayment(sel.id)}>
                  {t("showQr")}
                </Button>
              )}
            </>
          )}
        </DemoSheet>
      }
    >
      {S.groupByDay(payments).map((day) => (
        <Stack key={day.startMs} gap="$xs">
          <Row justifyContent="space-between" paddingVertical="$sm">
            <Text eyebrow role="heading">
              {S.dayTitle(t, day.startMs)}
            </Text>
            <Text variant="caption" color="$colorMuted">
              {t("received", S.czk(t, day.paidTotal))}
            </Text>
          </Row>
          <Card {...LIST}>
            {day.payments.map((x) => (
              <ListRow
                key={x.id}
                icon={S.paymentIcon(x)}
                title={S.czk(t, x.amountHalere)}
                description={S.rowDesc(t, x)}
                trailing={
                  <Pill
                    size="sm"
                    tone={S.statusTones[x.status]}
                    label={t(x.status)}
                  />
                }
                chevron={false}
                onPress={() => setSelId(x.id)}
              />
            ))}
          </Card>
        </Stack>
      ))}
    </DemoScreen>
  );
}

function WalletMock(p: { tabBar: ReactNode }) {
  const t = useT();
  const { balanceSats, czkPerBtc, withdraw } = S.useDemo();
  const [showSats, setShowSats] = useState(false);
  const [sheet, setSheet] = useState<"withdraw" | "cash" | null>(null);
  const [kind, setKind] = useState<WithdrawalKind>("linky");
  const [to, setTo] = useState("");
  const [amt, setAmt] = useState("");
  const [done, setDone] = useState<string | null>(null);

  const isCash = sheet === "cash";
  const isLinky = kind === "linky";
  const open = (next: "withdraw" | "cash") => {
    setSheet(next);
    setDone(null);
    setAmt("");
    setTo(next === "cash" ? "hynek@linky.fit" : DEF_TARGET[kind]);
  };
  const close = () => setSheet(null);
  const satsAmt = Number(amt.replace(/\s/gu, "")) || balanceSats;
  const canSend =
    Boolean(to.trim()) &&
    (isCash
      ? Number(amt.replace(",", ".")) > 0
      : satsAmt > 0 && satsAmt <= balanceSats);
  const czkBal = Math.round(S.satsToHalere(balanceSats, czkPerBtc) / 100);

  return (
    <DemoScreen
      title={t("wallet")}
      tabBar={p.tabBar}
      overlay={
        <DemoSheet
          open={sheet !== null}
          onClose={close}
          title={t(isCash ? "cash" : "wTitle")}
        >
          {done ? (
            <>
              <Notice tone="accent" title={done} />
              <Button onPress={close}>{t("done")}</Button>
            </>
          ) : (
            <>
              {!isCash && (
                <SegmentedControl
                  accessibilityLabel={t("wTitle")}
                  value={kind}
                  onValueChange={(next) => {
                    setKind(next);
                    setTo(DEF_TARGET[next]);
                  }}
                  options={[
                    { value: "linky", label: t("wLinky") },
                    { value: "lightning", label: "Lightning" },
                  ]}
                />
              )}
              <TextField
                label={t(
                  isCash ? "contact" : isLinky ? "wLinkyLabel" : "wLnLabel",
                )}
                value={to}
                onChangeText={setTo}
                autoCapitalize="none"
              />
              <TextField
                label={t("amount")}
                placeholder={isCash ? undefined : S.fmt(balanceSats)}
                value={amt}
                onChangeText={setAmt}
                inputMode={isCash ? "decimal" : "numeric"}
                trailing={isCash ? t("czk") : "sat"}
              />
              <Button
                icon={isCash ? "Banknote" : isLinky ? "Send" : "Zap"}
                disabled={!canSend}
                onPress={() => {
                  if (!isCash) withdraw(satsAmt);
                  setDone(
                    isCash
                      ? t("cashReq")
                      : t(isLinky ? "wLinkySent" : "wSent", S.fmt(satsAmt)),
                  );
                }}
              >
                {t(isCash ? "continue" : "send")}
              </Button>
            </>
          )}
        </DemoSheet>
      }
    >
      <Stack alignItems="center" paddingVertical="$xxl">
        <Pressable
          tooltip={t("switchUnit")}
          onPress={() => setShowSats((v) => !v)}
        >
          <Amount
            value={S.fmt(showSats ? balanceSats : czkBal)}
            unit={showSats ? "sat" : t("czk")}
          />
        </Pressable>
      </Stack>
      <Button
        icon="ArrowUpRight"
        minHeight="$controlLg"
        disabled={balanceSats === 0}
        onPress={() => open("withdraw")}
      >
        {t("withdraw")}
      </Button>
      <Button
        variant="secondary"
        icon="Banknote"
        minHeight="$controlLg"
        onPress={() => open("cash")}
      >
        {t("cash")}
      </Button>
    </DemoScreen>
  );
}

function SettingsMock(p: { tabBar: ReactNode }) {
  const t = useT();
  const { offerTips, setOfferTips } = S.useDemo();
  const [seed, setSeed] = useState<"closed" | "masked" | "shown">("closed");
  const vis = seed === "shown";
  const rows: readonly (readonly [IconName, string, string?])[] = [
    ["Store", SHOP_NAME, S.DEMO_ACCOUNT.display],
    ["QrCode", t("btcQrLabel"), t("universal")],
    ["Bitcoin", t("mint"), "cashu.cz"],
    ["MessageCircle", t("support")],
    ["Languages", t("language"), t("langName")],
  ];

  return (
    <DemoScreen
      title={t("settings")}
      tabBar={p.tabBar}
      overlay={
        <DemoSheet
          open={seed !== "closed"}
          onClose={() => setSeed("closed")}
          title={t("seed")}
        >
          <Text color="$colorMuted">{t("seedDesc")}</Text>
          <Card backgroundColor="$neutralSoft" gap="$xs">
            <Text mono color="$colorStrong">
              {vis ? SEED_TEXT : MASKED}
            </Text>
            {vis && (
              <Text variant="caption" color="$colorMuted">
                {t("seedNote")}
              </Text>
            )}
          </Card>
          <Button
            variant="secondary"
            icon={vis ? "EyeOff" : "Eye"}
            onPress={() => setSeed(vis ? "masked" : "shown")}
          >
            {t(vis ? "hide" : "show")}
          </Button>
          <Notice tone="warning" title={t("seedWarn")} />
        </DemoSheet>
      }
    >
      <Card {...LIST}>
        <ListRow
          icon="HandCoins"
          title={t("offerTips")}
          chevron={false}
          trailing={
            <Switch
              accessibilityLabel={t("offerTips")}
              value={offerTips}
              onValueChange={setOfferTips}
            />
          }
        />
        {rows.map(([icon, title, value]) => (
          <ListRow key={title} icon={icon} title={title} value={value} />
        ))}
        <ListRow
          icon="KeyRound"
          title={t("seed")}
          onPress={() => setSeed("masked")}
        />
        <ListRow icon="Trash2" title={t("reset")} destructive />
      </Card>
      <Text variant="caption" color="$colorMuted" textAlign="center">
        {APP_VERSION}
      </Text>
    </DemoScreen>
  );
}

export function StoryScreen({ screen }: { screen: StoryScreenKey }) {
  const t = useT();
  return screen === "qr" ? (
    <PaymentView payment={STORY_PAY} onPaid={noop} onClose={noop} />
  ) : (
    <TerminalMock
      initialInput={screen === "amount" ? "250" : ""}
      banner={
        screen === "paid" ? (
          <PaymentBanner
            contained
            title={t("paid")}
            amount={S.formatCrowns(STORY_PAY.amountHalere)}
            unit={t("czk")}
            direction="in"
          />
        ) : null
      }
      onOpenPayment={noop}
      onOpenSections={noop}
    />
  );
}

type SectionKey = "terminal" | "history" | "wallet" | "settings";
const NAV: readonly (readonly [SectionKey, NavItem<SectionKey>["icon"]])[] = [
  ["terminal", "QrCode"],
  ["history", "History"],
  ["wallet", "Bitcoin"],
  ["settings", "Settings"],
];

export function DemoApp(p: { accessibilityLabel: string; maxWidth: number }) {
  const t = useT();
  const { payments } = S.useDemo();
  const [sec, setSec] = useState<SectionKey>("terminal");
  const [payId, setPayId] = useState<string | null>(null);
  const [paid, setPaid] = useState<DemoPayment | null>(null);

  useEffect(() => {
    if (!paid) return;
    const id = setTimeout(() => setPaid(null), 3_000);
    return () => clearTimeout(id);
  }, [paid]);

  const activePay = payId ? payments.find(({ id }) => id === payId) : undefined;
  const tabBar = (
    <Stack gap="$none" paddingBottom="$lg" backgroundColor="$surface">
      <TabBar
        accessibilityLabel={t("nav")}
        items={NAV.map(([value, icon]) => ({ value, icon, label: t(value) }))}
        value={sec}
        onValueChange={setSec}
      />
    </Stack>
  );
  const toTerm = () => {
    setPayId(null);
    setSec("terminal");
  };

  return (
    <PhoneFrame {...p}>
      {activePay ? (
        <PaymentView
          payment={activePay}
          interactive
          onPaid={(x) => {
            setPaid(x);
            toTerm();
          }}
          onClose={toTerm}
        />
      ) : sec === "history" ? (
        <HistoryMock tabBar={tabBar} onOpenPayment={setPayId} />
      ) : sec === "wallet" ? (
        <WalletMock tabBar={tabBar} />
      ) : sec === "settings" ? (
        <SettingsMock tabBar={tabBar} />
      ) : (
        <TerminalMock
          initialInput=""
          banner={
            paid && (
              <PaymentBanner
                contained
                title={t("paid")}
                amount={S.formatCrowns(paid.amountHalere)}
                unit={t("czk")}
                direction="in"
                avatar={paid.payer ? { name: paid.payer } : undefined}
                onDismiss={() => setPaid(null)}
              />
            )
          }
          onOpenPayment={setPayId}
          onOpenSections={() => setSec("history")}
        />
      )}
    </PhoneFrame>
  );
}

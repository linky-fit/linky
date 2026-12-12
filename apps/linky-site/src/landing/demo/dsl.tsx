import * as UI from "@linky-fit/ui";
import { shadow, size } from "@linky-fit/ui/tokens";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import "./flow.css";

const {
  Stack: S,
  Row: R,
  Text: T,
  Button: B,
  IconButton: IB,
  ListRow: LR,
  Pill: P,
} = UI;
export const noop = () => undefined;
export const cap = { variant: "caption", color: "$colorMuted" } as const;
const ctr = { alignItems: "center", justifyContent: "center" } as const;
const rm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const stepCount = (...fs: boolean[]) => fs.filter(Boolean).length;
const tabSpecs = [
  ["profile", "Profile", null],
  ["contacts", "Contacts", "Users"],
  ["wallet", "Wallet", "Wallet"],
  ["collaboration", "Collaboration", "Handshake"],
  ["settings", "Settings", "Settings"],
] as const;
export type Tab = (typeof tabSpecs)[number][0];
const tabs = tabSpecs.map(([v]) => v);
export type Person = string;
const people = new Set(
  "Alex Rivers,Ben Ellis,Dave,Eva Lind,Eva Stone,Jan Kral,Lena Fox,Max Profit,Mia Novak,Mom,Sam Ortiz,Sofia Lane,Tomas Berg".split(
    ",",
  ),
);
export const avatarUri = (p: Person) =>
  `/avatars/${p.toLowerCase().replace(/ /g, "-")}.svg`;
const mintIcon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><linearGradient id="g" x2="1" y2="1"><stop stop-color="#2dd4bf"/><stop offset="1" stop-color="#0ea5e9"/></linearGradient><circle cx="12" cy="12" r="12" fill="url(#g)"/><text x="12" y="16.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="13" fill="#fff">M</text></svg>')}`;

export function useCues(cues: readonly number[]) {
  const [n, setN] = useState(rm ? cues.length : 0);
  useEffect(() => {
    if (rm) return;
    const t = cues.map((ms, i) => setTimeout(() => setN(i + 1), ms));
    return () => t.forEach(clearTimeout);
  }, [cues]);
  return n;
}
export function useInView() {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const io = new IntersectionObserver(
      ([e]) => setInView(e?.isIntersecting ?? false),
      { threshold: 0.5 },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return { ref, inView };
}
export type At = (cue: string) => boolean;
export function useFlow(spec: string): At {
  const [order, times] = useMemo(() => {
    const ps = spec.split(" ").map((p) => p.split(":"));
    return [ps.map(([k]) => k ?? ""), ps.map(([, v]) => Number(v))] as const;
  }, [spec]);
  const passed = useCues(times);
  return (cue) => {
    const i = order.indexOf(cue);
    return i >= 0 && passed > i;
  };
}
export const typingTicks = (s: string, start: number, step = 55) =>
  Array.from(s, (_, i) => start + i * step);
export const useTyped = (s: string, ticks: readonly number[]) =>
  Array.from(s).slice(0, useCues(ticks)).join("");

const tones = ["accent", "warning", "info", "neutral", "danger"] as const;
const sizes = ["xs", "sm", "md", "lg"] as const;
const vars = ["primary", "secondary", "ghost", "accent"] as const;
const g1 = ["$none", "$xxs", "$xs", "$sm", "$md"] as const;
const g2 = ["$lg", "$xl", "$xxl", "$xxxl", "$huge"] as const;
type Var = (typeof vars)[number];
const oneOf = <T extends string>(xs: readonly T[], s?: string) =>
  xs.find((x) => x === s);
const isIcon = (s: string): s is UI.IconName => s in UI.icons;
export const iconOf = (s?: string) => (s && isIcon(s) ? s : undefined);
const withIcon = (s: string | undefined, fn: (i: UI.IconName) => ReactNode) => {
  const i = iconOf(s);
  return i ? fn(i) : null;
};
const personOf = (s?: string) => {
  const n = s?.replace(/_/gu, " ");
  return n && people.has(n) ? n : undefined;
};
const gapOf = (s?: string) =>
  oneOf(g1, `$${s ?? ""}`) ?? oneOf(g2, `$${s ?? ""}`);

interface Ctx {
  at?: At;
  vars?: Record<string, string>;
  slots?: Record<string, ReactNode>;
}
const sub = (s: string, c: Ctx) =>
  s.replace(/\{(\w+)\}/gu, (_, k: string) => c.vars?.[k] ?? "");
const ev = (e: string, c: Ctx) =>
  e
    .split("&")
    .every((p) =>
      p.startsWith("!") ? !(c.at?.(p.slice(1)) ?? false) : (c.at?.(p) ?? false),
    );
const on = (e: string | undefined, c: Ctx) => Boolean(e && ev(e, c));
const flags = (s: string) =>
  Object.fromEntries(
    s
      .split(/\s+/u)
      .filter(Boolean)
      .map((p) => {
        const i = p.indexOf(":");
        return i < 0 ? [p, "1"] : [p.slice(0, i), p.slice(i + 1)];
      }),
  );
const parseCmd = (line: string, c: Ctx): [string, string[]] => {
  const sp = line.indexOf(" ");
  const raw = sp < 0 ? "" : sub(line.slice(sp + 1), c);
  return [
    sp < 0 ? line : line.slice(0, sp),
    raw.split(" | ").map((x) => x.trim()),
  ];
};
const backupWords =
  "duckling enlarge academic academic agency result length solution fridge kidney coal piece deal husband erode duke ajar critical decision keyboard".split(
    " ",
  );
const sheetCard = {
  className: "flow-sheet",
  gap: "$lg",
  paddingBottom: "$huge",
  borderRadius: "$none",
  borderTopLeftRadius: "$card",
  borderTopRightRadius: "$card",
} as const;

export const av = (name: Person, sz?: "xs" | "sm" | "md" | "lg") => (
  <UI.Avatar name={name} uri={avatarUri(name)} size={sz} />
);
export const ib = (
  icon: UI.IconName,
  label: string = icon,
  variant?: Var,
  sz?: "sm" | "lg",
  disabled?: boolean,
) => (
  <IB
    icon={icon}
    accessibilityLabel={label}
    variant={variant}
    size={sz}
    disabled={disabled}
    onPress={noop}
  />
);
const pBtn = (l: string, icon: UI.IconName, flex?: number, variant?: Var) => (
  <B
    icon={icon}
    variant={variant}
    borderRadius="$pill"
    flex={flex}
    onPress={noop}
  >
    {l}
  </B>
);
const pill = (label: string, tone?: (typeof tones)[number], sz?: "sm") => (
  <P label={label} tone={tone} size={sz} />
);
export const tokNode = (label: string, hint?: string) => (
  <P
    label={label}
    hint={hint}
    size={hint ? undefined : "sm"}
    tone="accent"
    leading={<UI.Avatar name="Mint" uri={mintIcon} size="xs" />}
  />
);
const previewCard = (
  <UI.LinkPreview
    site="linky.fit"
    faviconUri="/icon.svg"
    title="Dave on Linky"
    description="Builder. Pays for lunch in sats."
    imageUri={avatarUri("Dave")}
    href="https://linky.fit/p/dave"
  />
);
interface TapOpts {
  hold?: boolean;
  flex?: number;
  guide?: string;
  stretch?: boolean;
  key?: string | number;
}
export const tapWrap = (active: boolean, ch?: ReactNode, o?: TapOpts) => (
  <S
    key={o?.key}
    position="relative"
    className={active ? "flow-press" : ""}
    flex={o?.flex}
    alignSelf={o?.stretch ? "stretch" : undefined}
    {...(o?.guide ? { "data-guide": o.guide } : {})}
  >
    {ch}
    {active && (
      <S
        className={o?.hold ? "flow-tap flow-tap-hold" : "flow-tap"}
        backgroundColor="$colorMuted"
      />
    )}
  </S>
);
const tapRow = (
  keys: readonly string[],
  active?: string,
  extra?: ComponentProps<typeof R>,
) => (
  <R className="flow-fill" gap="$none" pointerEvents="none" {...extra}>
    {keys.map((k) => tapWrap(k === active, undefined, { flex: 1, key: k }))}
  </R>
);
const barBtn = (n?: UI.IconName, tap = false) =>
  n && tapWrap(tap, ib(n, n, undefined, "sm"), { key: n });
const brandTile = (slug: string, backgroundColor: string, lg = false) => {
  const [s, is] = [lg ? "$controlLg" : "$iconXl", lg ? size.iconLg : size.icon];
  return (
    <S
      width={s}
      height={s}
      borderRadius={lg ? "$card" : "$control"}
      {...ctr}
      style={{ backgroundColor }}
    >
      <img
        src={`/brands/${slug}.svg`}
        alt={lg ? "" : slug}
        width={is}
        height={is}
      />
    </S>
  );
};

const barNode = (a: string[], ctx: Ctx) => {
  const f = flags(a[3] ?? "");
  const c = personOf(f.contact);
  const tr = a[2]?.split(",").map(iconOf).filter(Boolean) ?? [];
  const content = c && (
    <R gap="$sm" flexShrink={1}>
      {av(c, "sm")}
      <T variant="label" bold color="$colorSubtle" numberOfLines={1}>
        {c}
      </T>
    </R>
  );
  const right = f.signal ? (
    brandTile("signal", "#3B45FD")
  ) : tr.length > 1 ? (
    <R gap="$xs">{tr.map((x) => barBtn(x))}</R>
  ) : (
    barBtn(tr[0], on(f.tapR, ctx))
  );
  return (
    <UI.TopBar
      large={Boolean(f.large)}
      title={a[0] || undefined}
      content={content}
      leading={barBtn(iconOf(a[1]), on(f.tapL, ctx))}
      trailing={right}
    />
  );
};
const tabNode = (a: string[], ctx: Ctx) => {
  const [tc, tn] = (a[1] ?? "").split(":");
  const items = tabSpecs.map(([value, label, icon]) =>
    icon ? { value, label, icon } : { value, label, leading: av("Dave", "xs") },
  );
  return (
    <S position="relative" backgroundColor="$surface" paddingBottom="$xl">
      <UI.TabBar
        accessibilityLabel="Sections"
        value={oneOf(tabs, a[0]) ?? "contacts"}
        onValueChange={noop}
        items={items}
      />
      {tapRow(tabs, on(tc, ctx) ? oneOf(tabs, tn) : undefined, {
        bottom: "$xl",
      })}
    </S>
  );
};
const composerNode = (a: string[], ctx: Ctx) => {
  const [draft = "", f] = [a[0], flags(a[1] ?? "")];
  const [sent, stacked] = [draft !== "", Boolean(f.stacked)];
  const actions = !stacked && (
    <>
      {tapWrap(on(f.tapReq, ctx), ib("Request", "Request", "secondary"))}
      {tapWrap(on(f.tapPay, ctx), pBtn("Pay", "HandCoins"), {
        guide: "chat-pay",
      })}
    </>
  );
  const [ic, lb, vr] = sent
    ? (["Send", "Send", "primary"] as const)
    : (["Images", "Attach images", "secondary"] as const);
  const trail = tapWrap(on(f.tapSend, ctx), ib(ic, lb, vr, "sm"));
  const menu =
    stacked && sent
      ? { label: "More actions", open: false, onOpenChange: noop, items: null }
      : undefined;
  return (
    <S paddingBottom="$xl">
      <UI.MessageComposerFrame actions={actions} menu={menu}>
        <UI.RichTextInput
          ref={(el) => {
            if (el instanceof HTMLElement) el.textContent = draft;
          }}
          placeholder="Message"
          empty={!sent}
          trailing={trail}
        />
      </UI.MessageComposerFrame>
      {stacked && !sent && (
        <R
          gap="$sm"
          paddingHorizontal="$lg"
          paddingBottom="$md"
          transition="base"
          enterStyle={{ opacity: 0 }}
        >
          {pBtn("Request", "Request", 1, "secondary")}
          {pBtn("Pay", "HandCoins", 1)}
        </R>
      )}
    </S>
  );
};
const msgNode = (
  ch: ReactNode,
  out?: boolean,
  time?: string,
  react?: string,
) => {
  const b = typeof ch === "string" ? <T>{ch}</T> : ch;
  const footer = (react || time) && (
    <>
      {react && (
        <S className="flow-arrive">
          <R gap="$xs">
            <UI.Chip label={react} selected onPress={noop} />
          </R>
        </S>
      )}
      {time && <T {...cap}>{time}</T>}
    </>
  );
  const body = out ? (
    <R alignItems="flex-end" gap="$sm">
      <S flexShrink={1}>{b}</S>
      <UI.Icon name="CheckCheck" size="sm" color="$accent" />
    </R>
  ) : (
    b
  );
  return (
    <UI.MessageBubble direction={out ? "outgoing" : "incoming"} footer={footer}>
      {body}
    </UI.MessageBubble>
  );
};

type Enter = "push" | "back" | "modal";
type SceneItem = ReactNode | readonly [Enter, ReactNode];
export function runFlowSpec(
  spec: string,
  at: At,
  vars?: Record<string, string>,
  slots?: Record<string, ReactNode>,
  overlay?: ReactNode,
): ReactNode {
  let cur = 0;
  const items: SceneItem[] = spec
    .trim()
    .split(/\n===/u)
    .map((chunk, i) => {
      let enter: Enter | "" = "";
      let body = chunk.trim();
      if (i > 0) {
        const nl = body.indexOf("\n");
        const [e = "", cue = ""] = (nl < 0 ? body : body.slice(0, nl)).split(
          ":",
        );
        if (e === "push" || e === "back" || e === "modal") enter = e;
        if (cue && at(cue)) cur++;
        body = nl < 0 ? "" : body.slice(nl + 1).trim();
      }
      const node = body.startsWith("@")
        ? (slots?.[body.slice(1)] ?? null)
        : pg(body, at, vars, slots);
      return enter ? ([enter, node] as const) : node;
    });
  const curItem = items[cur];
  const enter = Array.isArray(curItem) ? curItem[0] : undefined;
  const leave =
    enter === "push"
      ? "flow-push-out"
      : enter === "back"
        ? "flow-back-out"
        : "";
  return (
    <S flex={1} position="relative" overflow="hidden">
      {items.map(
        (it, i) =>
          (i === cur || i === cur - 1) && (
            <S
              key={i}
              className={`flow-fill flow-scene ${i === cur ? (enter ? `flow-${enter}-in` : "") : leave}`}
              zIndex={i === cur - 1 && enter === "back" ? 1 : 0}
              backgroundColor="$background"
            >
              {Array.isArray(it) ? it[1] : it}
            </S>
          ),
      )}
      {overlay}
    </S>
  );
}
export const flow = (
  cues: string,
  spec: string,
  opts?: (at: At) => {
    at?: At;
    vars?: Record<string, string>;
    slots?: Record<string, ReactNode>;
    overlay?: ReactNode;
  },
): ComponentType =>
  function FlowDemo() {
    const at = useFlow(cues);
    const o = opts?.(at);
    return runFlowSpec(spec, o?.at ?? at, o?.vars, o?.slots, o?.overlay);
  };
export const payOverlay = (
  show: boolean,
  title: string,
  amount: string,
  person: Person | undefined,
  direction: "in" | "out",
  pending = false,
  hidden = false,
) =>
  show ? (
    <S
      className={`flow-fill ${hidden ? "flow-overlay-out" : "flow-fade-in"}`}
      zIndex="$overlay"
      pointerEvents="none"
    >
      <UI.PaymentBanner
        title={title}
        amount={amount}
        unit="sat"
        avatar={person ? { name: person, uri: avatarUri(person) } : undefined}
        direction={direction}
        pending={pending}
        contained
        onDismiss={noop}
      />
    </S>
  ) : null;
export const amountPad = (
  amount: string,
  note: string,
  key: string | undefined,
  press: number,
  tapNote = false,
  clear = "Clear",
  readOnly = false,
) => (
  <S gap="$md">
    <UI.Card alignItems="center">
      <UI.Amount value={amount} unit="sat" size="lg" />
    </UI.Card>
    {tapWrap(
      tapNote,
      <UI.TextField
        label="Note"
        hideLabel
        placeholder="Add a note"
        value={note}
        {...(readOnly ? { readOnly: true } : { onChangeText: noop })}
        textAlign="center"
      />,
    )}
    <S position="relative">
      <UI.Keypad
        accessibilityLabel="Amount (sat)"
        onKeyPress={noop}
        labels={{ clear, decimal: ".", delete: "Delete" }}
      />
      <S className="flow-fill" gap="$md" pointerEvents="none">
        {["123", "456", "789", "C0⌫"].map((r) => (
          <S key={r} flex={1} position="relative">
            {tapRow(
              Array.from(r, (k) => (k === key ? `${k}${press}` : k)),
              key ? `${key}${press}` : undefined,
              { gap: "$md" },
            )}
          </S>
        ))}
      </S>
    </S>
  </S>
);
export const tappedToast = (
  key: string,
  title: string,
  actions: readonly string[],
  tapped = false,
) => (
  <UI.ToastStack key={key}>
    <S className="flow-arrive" position="relative">
      <UI.Toast
        title={title}
        actions={actions.map((label) => ({ label, onPress: noop }))}
      />
      {tapped && (
        <S position="absolute" right="$xl" top="$lg">
          {tapWrap(true)}
        </S>
      )}
    </S>
  </UI.ToastStack>
);
const overlayBox = (closing: boolean, isSheet: boolean, inner: ReactNode[]) => (
  <S
    className={`flow-fill ${closing ? (isSheet ? "flow-sheet-closing" : "flow-overlay-out") : ""}`}
    zIndex="$overlay"
    {...(isSheet
      ? { justifyContent: "flex-end" }
      : { ...ctr, padding: "$xxl" })}
  >
    <S
      className={`flow-fill ${isSheet ? "flow-sheet-backdrop" : "flow-fade-in"}`}
      backgroundColor="$scrim"
    />
    <UI.Card
      position="relative"
      padding="$xl"
      boxShadow={shadow.floating}
      {...(isSheet ? sheetCard : { width: "$sheetWidth", maxWidth: "100%" })}
    >
      {inner}
    </UI.Card>
  </S>
);

const textPresets: Record<string, ComponentProps<typeof T>> = {
  h: { variant: "title" },
  heading: { variant: "heading" },
  display: { variant: "display", color: "$colorStrong", textAlign: "center" },
  muted: { color: "$colorMuted" },
  subtle: { color: "$colorSubtle" },
  cap,
  label: { variant: "label" },
  mono: { mono: true, textAlign: "center" },
  eyebrow: { eyebrow: true },
};
const boxProps = (
  f: Record<string, string>,
  isRow = false,
): ComponentProps<typeof S> => {
  const p: ComponentProps<typeof S> = {};
  if (f.centerY || (!isRow && f.center)) p.alignItems = "center";
  else if (f.start) p.alignItems = "flex-start";
  else if (f.stretch) p.alignItems = "stretch";
  if (f.between) p.justifyContent = "space-between";
  else if (f.centerY || (isRow && f.center)) p.justifyContent = "center";
  if (f.flex) {
    p.flex = 1;
    p.minWidth = 0;
  }
  if (f.wrap) p.flexWrap = "wrap";
  if (f.rel) p.position = "relative";
  if (f.py) p.paddingVertical = gapOf(f.py);
  if (f.px) p.paddingHorizontal = gapOf(f.px);
  if (f.pb) p.paddingBottom = gapOf(f.pb);
  if (f.pt) p.paddingTop = gapOf(f.pt);
  return p;
};
const blocks: Record<
  string,
  (a: string[], inner: ReactNode[], ctx: Ctx) => ReactNode
> = {
  sec: (a, inner) => (
    <UI.Section title={a[0] || undefined} grouped={Boolean(a[1])}>
      {inner}
    </UI.Section>
  ),
  card: (a, inner) => <UI.Card gap={gapOf(a[0] || "md")}>{inner}</UI.Card>,
  col: (a, inner) => {
    const f = flags(a[1] ?? "");
    return (
      <S
        gap={gapOf(a[0] || "sm")}
        {...boxProps(f)}
        {...(f.guide ? { "data-guide": f.guide } : {})}
      >
        {inner}
      </S>
    );
  },
  row: (a, inner) => (
    <R gap={gapOf(a[0] || "sm")} {...boxProps(flags(a[1] ?? ""), true)}>
      {inner}
    </R>
  ),
  scroll: (a, inner, ctx) => (
    <S flex={1} position="relative" overflow="hidden">
      <S
        className={`flow-scroll ${ev(a[0] ?? "", ctx) ? "flow-scroll-end" : ""}`}
        position="absolute"
        left="$none"
        right="$none"
        gap={gapOf(a[1] || "lg")}
        paddingHorizontal={a[3] ? gapOf(a[3]) : "$xl"}
        paddingTop={gapOf(a[2] || "lg")}
        paddingBottom="$huge"
      >
        {inner}
      </S>
    </S>
  ),
  sheet: (a, inner, ctx) => overlayBox(on(a[0], ctx), true, inner),
  dialog: (a, inner, ctx) => overlayBox(on(a[0], ctx), false, inner),
  bubble: (a, inner) => (
    <UI.MessageBubble direction={a[0] === ">" ? "outgoing" : "incoming"}>
      {inner}
    </UI.MessageBubble>
  ),
};

const rowTrailing = (f: Record<string, string>, label: string, ctx: Ctx) => {
  if (f.btn) {
    const [bl = "", bv = "secondary", bt = ""] = f.btn.split("~");
    const b = (
      <B size="sm" variant={oneOf(vars, bv)} onPress={noop}>
        {bl.replace(/_/gu, " ")}
      </B>
    );
    return bt ? tapWrap(ev(bt, ctx), b) : b;
  }
  if (f.pill) {
    const [pl = "", pt = "neutral"] = f.pill.split("~");
    return pill(pl.replace(/_/gu, " "), oneOf(tones, pt), "sm");
  }
  if (f.sw)
    return (
      <UI.Switch
        accessibilityLabel={label}
        value={f.sw === "1"}
        onValueChange={noop}
      />
    );
  return (
    f.price && (
      <T variant="label" bold numberOfLines={1}>
        {f.price.replace(/_/gu, " ")}
      </T>
    )
  );
};

const leaves: Record<string, (a: string[], ctx: Ctx) => ReactNode> = {
  slot: (a, ctx) => ctx.slots?.[a[0] ?? ""] ?? null,
  div: () => <UI.Divider />,
  day: (a) => <UI.DaySeparator label={a[0] ?? "Today"} />,
  brandHero: () => <UI.BrandHero />,
  brandMark: () => <UI.BrandMark size="iconXl" />,
  preview: () => previewCard,
  icon: (a) =>
    withIcon(a[0], (n) => (
      <UI.Icon
        name={n}
        size={a[1] === "sm" ? "sm" : "md"}
        color="$colorMuted"
      />
    )),
  pill: (a) =>
    pill(a[0] ?? "", oneOf(tones, a[1]), a[2] === "sm" ? "sm" : undefined),
  amt: (a) => (
    <UI.Amount
      value={a[0] ?? ""}
      unit={a[1] ?? "sat"}
      size={a[2] === "lg" || a[2] === "xl" ? a[2] : "md"}
      caption={a[3] || undefined}
    />
  ),
  qr: (a) => (
    <UI.QRCode
      value={a[0] ?? ""}
      accessibilityLabel="Copy"
      badge={iconOf(a[1])}
      onPress={noop}
    />
  ),
  av: (a) => {
    const p = personOf(a[0]);
    return p ? av(p, oneOf(sizes, a[1])) : null;
  },
  notice: (a) => (
    <UI.Notice
      tone={oneOf(tones, a[0])}
      title={a[1] ?? ""}
      description={a[2] ?? ""}
    />
  ),
  msg: (a) =>
    msgNode(a[1] ?? "", a[0] === ">", a[2] || undefined, a[3] || undefined),
  tok: (a) => msgNode(tokNode(a[1] ?? "", a[2] ?? ""), a[0] === ">"),
  stepper: (a) => (
    <UI.Stepper
      accessibilityLabel={a[0] ?? ""}
      decreaseLabel="Decrease delay"
      increaseLabel="Increase delay"
      min={0}
      max={30}
      step={5}
      value={0}
      valueText="0 s"
      onValueChange={noop}
    />
  ),
  btn: (a, ctx) => {
    const f = flags(a[4] ?? "");
    return (
      <B
        icon={iconOf(a[1])}
        variant={oneOf(vars, a[2])}
        size={a[3] === "sm" ? "sm" : undefined}
        disabled={f.disabled ? ev(f.disabled, ctx) : undefined}
        loading={f.loading ? ev(f.loading, ctx) : undefined}
        flex={f.flex ? 1 : undefined}
        flexDirection={f.col ? "column" : undefined}
        paddingVertical={f.col ? "$xl" : undefined}
        alignSelf={f.start ? "flex-start" : undefined}
        onPress={noop}
      >
        {a[0]}
      </B>
    );
  },
  iconbtn: (a) =>
    withIcon(a[0], (n) =>
      ib(
        n,
        a[1] || n,
        oneOf(vars, a[2]),
        a[3] === "sm" || a[3] === "lg" ? a[3] : undefined,
        a[4] === "disabled",
      ),
    ),
  li: (a, ctx) => {
    const f = flags(a[4] ?? "");
    const [p, dp] = [personOf(f.av), personOf(f.descAv)];
    const leading = p
      ? av(p, f.avSz === "md" ? "md" : undefined)
      : f.leadPill && (
          <S minWidth="$control">{pill(f.leadPill, undefined, "sm")}</S>
        );
    const desc = dp ? (
      <R gap="$xs" alignItems="center">
        {av(dp, "xs")}
        <T {...cap} numberOfLines={1}>
          {a[3]}
        </T>
      </R>
    ) : (
      a[3] || undefined
    );
    const title = f.accent ? (
      <T bold color="$accentText">
        {a[0]}
      </T>
    ) : (
      a[0]
    );
    return (
      <LR
        icon={iconOf(a[1])}
        iconTone={oneOf(tones, f.tone)}
        leading={leading}
        title={title}
        value={a[2] || undefined}
        description={desc}
        chevron={f.noChev ? false : undefined}
        selected={f.sel ? ev(f.sel, ctx) : undefined}
        trailing={rowTrailing(f, a[0] ?? "", ctx)}
        onPress={f.static || f.sw ? undefined : noop}
      />
    );
  },
  f: (a, ctx) => {
    const f = flags(a[3] ?? "");
    const trailing = f.trailing && (
      <B variant="ghost" size="sm" onPress={noop}>
        {f.trailing}
      </B>
    );
    return (
      <UI.TextField
        label={a[0] ?? ""}
        hideLabel={Boolean(f.hide)}
        value={a[1] ?? ""}
        placeholder={a[2] || undefined}
        hint={f.hint ? sub(f.hint.replace(/_/gu, " "), ctx) : undefined}
        trailing={trailing}
        {...(f.hide ? { readOnly: true } : { onChangeText: noop })}
      />
    );
  },
  seg: (a, ctx) => {
    const opts = (a[2] ?? "").split(",").map((p) => {
      const [value = "", label = ""] = p.split(":");
      return { value, label };
    });
    const [tc, tk] = (a[3] ?? "").split(":");
    return (
      <S position="relative">
        <UI.SegmentedControl
          accessibilityLabel={a[0] ?? ""}
          value={a[1] ?? ""}
          options={opts}
          onValueChange={noop}
        />
        {tc &&
          tapRow(
            opts.map((o) => o.value),
            ev(tc, ctx) ? tk : undefined,
          )}
      </S>
    );
  },
  progress: (a) => {
    const [val, steps] = [Number(a[0]), a[2]?.split(",")];
    const bar = (
      <UI.Progress
        value={val}
        max={steps?.length ?? 100}
        segments={steps?.length}
        accessibilityLabel={a[1] ?? ""}
      />
    );
    return steps ? (
      <S className="proxy-progress" gap="$xs" width="100%">
        {bar}
        <R gap="$xs" alignItems="flex-start">
          {steps.map((l, i) => (
            <T
              key={l}
              flex={1}
              variant="caption"
              bold
              textAlign="center"
              color={i < val ? "$colorSubtle" : "$colorMuted"}
            >
              {l}
            </T>
          ))}
        </R>
      </S>
    ) : (
      <R gap="$sm">
        <S flex={1}>{bar}</S>
        <T {...cap} bold>
          {a[1]}
        </T>
      </R>
    );
  },
  fab: (a, ctx) =>
    withIcon(a[0], (n) => (
      <S position="absolute" right="$xl" bottom="$xxxl">
        {tapWrap(on(a[2], ctx), ib(n, a[1] ?? "", "primary", "lg"))}
      </S>
    )),
  tiles: (a, ctx) => {
    const [tc, tn] = (a[1] ?? "").split(":");
    return (
      <R gap="$sm" alignItems="stretch">
        {(a[0] ?? "").split(",").map((x) => {
          const [n, label = ""] = x.split(":");
          const tile = (
            <UI.OptionTile
              label={label}
              icon={iconOf(n)}
              flexGrow={1}
              onPress={noop}
            />
          );
          return tapWrap(label === tn && on(tc, ctx), tile, {
            flex: 1,
            key: label,
          });
        })}
      </R>
    );
  },
  apps: (a, ctx) => (
    <R justifyContent="space-between">
      {"Signal:#3B45FD,WhatsApp:#25D366,Telegram:#26A5E4,Messenger:#0866FF"
        .split(",")
        .map((x) => {
          const [name = "", color = ""] = x.split(":");
          const slug = name.toLowerCase();
          return (
            <S key={slug} alignItems="center" gap="$xs">
              {tapWrap(
                slug === "signal" && on(a[0], ctx),
                brandTile(slug, color, true),
              )}
              <T variant="caption">{name}</T>
            </S>
          );
        })}
    </R>
  ),
  payers: () =>
    (
      [
        ["CZK", ["Alex Rivers", "Mia Novak", "Tomas Berg"]],
        ["EUR", ["Sofia Lane", "Jan Kral"]],
      ] as const
    ).map(([c, ps]) => (
      <R key={c}>
        {pill(c, undefined, "sm")}
        <UI.AvatarGroup
          people={ps.map((name) => ({ name, uri: avatarUri(name) }))}
        />
        <T variant="label" color="$colorMuted" numberOfLines={1} flexShrink={1}>
          {ps.join(", ")}
        </T>
      </R>
    )),
  words: (a) => (
    <R flexWrap="wrap" gap="$sm">
      {backupWords.map((w, i) => (
        <S key={i} flexBasis="40%" flexGrow={1}>
          <UI.TextField
            label={`Word ${i + 1}`}
            hideLabel
            value={i < Number(a[0]) ? w : ""}
            onChangeText={noop}
            trailing={String(i + 1)}
          />
        </S>
      ))}
    </R>
  ),
  people: (a, ctx) => {
    const [tc, tp] = (a[1] ?? "").split(":");
    return (a[0] ?? "").split(",").map((n) => {
      const p = personOf(n);
      return (
        p &&
        tapWrap(
          p === tp && on(tc, ctx),
          <LR leading={av(p)} title={p} onPress={noop} />,
          {
            key: p,
          },
        )
      );
    });
  },
  payrow: (a) => {
    const [p, f] = [personOf(a[0]), flags(a[5] ?? "")];
    const desc = (
      <S gap="$xxs">
        {a[1] && (
          <T variant="caption" color="$colorSubtle" numberOfLines={1}>
            {a[1]}
          </T>
        )}
        <R gap="$sm" flexWrap="wrap" alignItems="center">
          <T {...cap}>{a[2]}</T>
          {a[3] && pill(a[3], "neutral", "sm")}
        </R>
      </S>
    );
    const trailing = (
      <T variant="label" bold color={f.inc ? "$accentText" : "$dangerText"}>
        {a[4]}
      </T>
    );
    const row = (
      <LR
        leading={p ? av(p) : <UI.Avatar name={a[0] ?? ""} fallback="⚡️" />}
        title={a[0] ?? ""}
        description={desc}
        trailing={trailing}
        chevron={false}
      />
    );
    return f.added ? (
      <S className="recurring-added" position="relative">
        <S className="recurring-highlight" backgroundColor="$accentSoft" />
        {row}
      </S>
    ) : (
      row
    );
  },
};

function renderList(
  lines: string[],
  start: number,
  ctx: Ctx,
): [ReactNode[], number] {
  const out: ReactNode[] = [];
  let i = start;
  for (; i < lines.length; i++) {
    let line = (lines[i] ?? "").trim();
    if (!line || line.startsWith("//")) continue;
    if (line === "end") return [out, i];
    if (line.startsWith("?")) {
      const sp = line.indexOf(" ");
      if (sp < 0 || !ev(line.slice(1, sp), ctx)) {
        const nextCmd =
          line
            .slice(sp + 1)
            .trim()
            .split(" ")[0] ?? "";
        if (nextCmd in blocks) {
          for (let d = 1; ++i < lines.length && d > 0; ) {
            const t =
              (lines[i] ?? "")
                .trim()
                .replace(/^\?\S+\s+/u, "")
                .split(" ")[0] ?? "";
            d += t in blocks ? 1 : t === "end" ? -1 : 0;
          }
          i--;
        }
        continue;
      }
      line = line.slice(sp + 1).trim();
    }
    const doArrive = line.startsWith("arrive ");
    if (doArrive) line = line.slice(7).trim();
    const tapM = /^tap\(([^)]+)\)\s+/u.exec(line);
    const [tapExpr, ...mods] = tapM?.[1] ? tapM[1].split(",") : [];
    if (tapM) line = line.slice(tapM[0].length).trim();
    const [cmd, a] = parseCmd(line, ctx);
    let node: ReactNode = null;
    if (cmd in blocks) {
      const [inner, endIdx] = renderList(lines, i + 1, ctx);
      i = endIdx;
      node = blocks[cmd]?.(a, inner, ctx) ?? null;
    } else if (cmd in textPresets) {
      const [f, pr] = [flags(a[1] ?? ""), textPresets[cmd]];
      node = (
        <T
          {...pr}
          bold={Boolean(f.bold) || undefined}
          color={f.accent ? "$accentText" : pr?.color}
          textAlign={f.center ? "center" : pr?.textAlign}
          flex={f.flex ? 1 : undefined}
        >
          {a[0]}
        </T>
      );
    } else node = leaves[cmd]?.(a, ctx) ?? null;
    if (node !== null) {
      if (tapExpr)
        node = tapWrap(ev(tapExpr, ctx), node, {
          hold: mods.includes("hold"),
          ...(mods.includes("flex") ? { flex: 1 } : {}),
          stretch: mods.includes("stretch"),
        });
      out.push(
        <Fragment key={i}>
          {doArrive ? <S className="flow-arrive">{node}</S> : node}
        </Fragment>,
      );
    }
  }
  return [out, i];
}

export function pg(
  spec: string,
  at?: At,
  vars?: Record<string, string>,
  slots?: Record<string, ReactNode>,
): ReactNode {
  const ctx: Ctx = {
    ...(at ? { at } : {}),
    ...(vars ? { vars } : {}),
    ...(slots ? { slots } : {}),
  };
  const [main = "", ov = ""] = spec.trim().split("---overlay");
  let [bar, footer, isScroll]: [ReactNode, ReactNode, boolean] = [
    null,
    null,
    false,
  ];
  let bodyProps: ComponentProps<typeof S> = { paddingTop: "$lg" };
  const body: string[] = [];
  for (const raw of main.split(/\n|;;/u)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    const [cmd, a] = parseCmd(line, ctx);
    if (cmd === "bar") bar = barNode(a, ctx);
    else if (cmd === "tab") footer = tabNode(a, ctx);
    else if (cmd === "composer") footer = composerNode(a, ctx);
    else if (cmd === "body") {
      const f = flags(a[2] ?? "");
      isScroll = Boolean(f.raw);
      bodyProps = {
        paddingTop: gapOf(a[0] || "lg"),
        gap: gapOf(a[1] || "md"),
        ...boxProps(f),
      };
    } else body.push(raw);
  }
  const [bodyNodes] = renderList(body, 0, ctx);
  const [overlayNodes] = ov ? renderList(ov.split(/\n|;;/u), 0, ctx) : [[]];
  return (
    <>
      {bar}
      {isScroll ? (
        bodyNodes
      ) : (
        <S
          flex={1}
          gap="$md"
          paddingHorizontal="$xl"
          overflow="hidden"
          {...bodyProps}
        >
          {bodyNodes}
        </S>
      )}
      {footer}
      {overlayNodes}
    </>
  );
}

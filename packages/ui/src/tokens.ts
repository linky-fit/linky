const p = {
  w: "#ffffff",
  b: "#000000",
  s5: "#f8fafc",
  s4: "#94a3b8",
  s50: "#64748b",
  s9: "#0f172a",
  s95: "#020617",
  t5: "#14b8a6",
  t7: "#0f766e",
  a5: "#f59e0b",
  k4: "#38bdf8",
  i3: "#b8b0a1",
  i5: "#6f685b",
  i7: "#2b2721",
  i9: "#0a0908",
  g4: "#d8ae3a",
};

const a = (hex: string, op: number) =>
  `${hex}${Math.round(op * 255)
    .toString(16)
    .padStart(2, "0")}`;

export const space = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
};
export const radius = {
  none: 0,
  sm: 8,
  control: 14,
  card: 20,
  message: 18,
  messageJoin: 6,
  sheet: 24,
  device: 48,
  pill: 999,
};
export const size = {
  none: 0,
  track: 6,
  dot: 10,
  iconSm: 16,
  icon: 20,
  iconLg: 24,
  iconXl: 40,
  controlSm: 32,
  control: 44,
  avatar: 48,
  controlLg: 56,
  row: 64,
  hero: 112,
  column: 160,
  device: 300,
  brandHero: 220,
  qr: 240,
  sidebar: 360,
  form: 420,
  sheetWidth: 520,
  readable: 640,
  contentWidth: 720,
  appWidth: 1240,
};

export const border = { hairline: 1, emphasis: 2, focus: 3 };
export const iconStroke = 2;
export const letterSpacing = { eyebrow: 1, headline: -2 };
export const opacity = { disabled: 0.5, disabledFill: 0.35, dimmed: 0.8 };
export const zIndex = {
  base: 0,
  raised: 1,
  sticky: 10,
  overlay: 80,
  toast: 100,
};
export const duration = { fast: 150, base: 220, slow: 420, countdown: 1000 };
export const easing = {
  standard: "ease-out",
  overshoot: "cubic-bezier(0.2, 0.9, 0.3, 1.2)",
};
export const enterScale = { subtle: 0.96, pop: 0.8 };
export const breakpoint = { wide: 961 };
export const shadow = {
  raised: "0px 4px 12px $shadowColor",
  floating: "0px 16px 40px $shadowColor",
};
export const fontFamily = {
  body: "Manrope, system-ui, sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  handwriting: "Caveat, cursive",
};
export const fontWeight = {
  regular: "400",
  semibold: "600",
  bold: "700",
} as const;

export const typography = {
  size: {
    caption: 12,
    label: 14,
    body: 16,
    title: 18,
    heading: 22,
    display: 32,
    amount: 48,
    headline: 80,
  },
  lineHeight: {
    caption: 16,
    label: 20,
    body: 24,
    title: 24,
    heading: 28,
    display: 40,
    amount: 52,
    headline: 84,
  },
  weight: {
    caption: "regular",
    label: "semibold",
    body: "regular",
    title: "bold",
    heading: "bold",
    display: "bold",
    amount: "bold",
    headline: "bold",
  },
} as const satisfies {
  size: object;
  lineHeight: object;
  weight: Record<string, keyof typeof fontWeight>;
};
export type TextVariant = keyof typeof typography.size;

const core = (
  bg: readonly [string, string, string, string],
  nt: readonly [string, string, string, string],
  fg: readonly [string, string, string, string],
  ui: readonly [string, string, string, string, string],
  ac: readonly [string, string, string, string, string, string],
) => ({
  background: bg[0],
  backgroundPress: bg[1],
  surface: bg[2],
  surfaceRaised: bg[3],
  neutral: nt[0],
  neutralSoft: nt[1],
  bubble: nt[2],
  knob: nt[3],
  color: fg[0],
  colorStrong: fg[1],
  colorSubtle: fg[2],
  colorMuted: fg[3],
  placeholderColor: ui[0],
  selectionColor: ui[1],
  borderColor: ui[2],
  borderColorHover: ui[3],
  outlineColor: ui[4],
  accent: ac[0],
  accentHover: ac[1],
  accentPress: ac[2],
  onAccent: ac[3],
  accentSoft: ac[4],
  accentText: ac[5],
});

const dark = {
  ...core(
    ["#070b14", "#313d54", "#161e2c", "#253044"],
    [p.s50, a(p.s4, 0.18), "#1a2332", p.s5],
    ["#e2e8f0", p.s5, "#cbd5e1", p.s4],
    [p.s4, a(p.t5, 0.4), a(p.s4, 0.2), a(p.s4, 0.35), a(p.t5, 0.4)],
    ["#2dd4bf", "#5eead4", p.t5, "#042f2e", a(p.t5, 0.18), "#99f6e4"],
  ),
  shadowColor: a(p.b, 0.4),
  scrim: a(p.s95, 0.7),
  danger: "#f87171",
  onDanger: "#450a0a",
  dangerSoft: a("#ef4444", 0.14),
  dangerText: "#fecaca",
  warning: p.a5,
  warningSoft: a(p.a5, 0.16),
  warningText: "#fde68a",
  info: p.k4,
  infoSoft: a(p.k4, 0.16),
  infoText: "#7dd3fc",
  cashu: "#a78bfa",
  onCashu: p.s95,
  cashuSoft: a("#8b5cf6", 0.18),
  cashuText: "#ddd6fe",
  onchain: p.g4,
  onOnchain: "#2b1d03",
  onchainSoft: a(p.g4, 0.16),
  onchainText: "#efd88e",
  qrBackground: p.w,
  qrForeground: p.s95,
  bezel: "#1e293b",
};
export type ThemeColors = typeof dark;

const light: ThemeColors = {
  ...dark,
  ...core(
    ["#f2f4f7", "#d5dde6", p.w, "#e7ecf1"],
    [p.s4, a(p.s50, 0.14), p.w, p.w],
    [p.s9, p.s95, "#334155", "#475569"],
    [p.s50, a(p.t5, 0.3), a(p.s9, 0.12), a(p.s9, 0.25), a(p.t5, 0.4)],
    [p.t7, "#115e59", "#134e4a", p.w, a(p.t5, 0.14), "#115e59"],
  ),
  shadowColor: a(p.s9, 0.14),
  scrim: a(p.s9, 0.4),
  danger: "#b91c1c",
  onDanger: p.w,
  dangerSoft: a("#ef4444", 0.12),
  dangerText: "#991b1b",
  warning: "#d97706",
  warningText: "#92400e",
  info: "#0284c7",
  infoSoft: a("#0ea5e9", 0.12),
  infoText: "#075985",
  cashu: "#6d28d9",
  onCashu: p.w,
  cashuSoft: a("#8b5cf6", 0.14),
  cashuText: "#5b21b6",
  onchainSoft: a("#c4922a", 0.2),
  onchainText: "#6b4d0f",
  bezel: p.s95,
};

const darkFazole: ThemeColors = {
  ...dark,
  ...core(
    [p.i9, "#1f1c18", "#151310", p.i7],
    [p.i5, a(p.i3, 0.12), "#1f1d1a", "#f6f4ef"],
    ["#ebe7df", "#f6f4ef", "#d6d0c4", "#978e7e"],
    [p.i5, a(p.g4, 0.4), a(p.i3, 0), a(p.i3, 0), a(p.g4, 0.6)],
    [p.g4, "#e5c45f", "#c4922a", p.i9, a(p.g4, 0.16), "#efd88e"],
  ),
  shadowColor: a(p.b, 0.5),
  scrim: a(p.i9, 0.74),
  warning: "#fb923c",
  warningSoft: a("#f97316", 0.14),
  warningText: "#fed7aa",
  infoSoft: a(p.k4, 0.14),
  onCashu: p.i9,
  onOnchain: p.i9,
  qrForeground: p.b,
  bezel: p.i7,
};

const outDim = a(p.b, 0.25);
const outSoft = a(p.b, 0.15);
const outgoing: ThemeColors = {
  ...dark,
  ...core(
    [p.t7, a(p.b, 0.3), a(p.b, 0.18), outDim],
    ["#99f6e4", outSoft, p.t7, p.w],
    [p.w, p.w, "#f0fdfa", "#ccfbf1"],
    ["#99f6e4", a(p.w, 0.3), a(p.w, 0.25), a(p.w, 0.4), a(p.w, 0.6)],
    [p.w, "#f0fdfa", "#ccfbf1", "#134e4a", outSoft, p.w],
  ),
  dangerSoft: outDim,
  warningSoft: outDim,
  infoSoft: outDim,
  cashuSoft: outDim,
  onchainSoft: outDim,
};

export const themes = {
  dark,
  light,
  dark_fazole: darkFazole,
  dark_outgoing: outgoing,
  light_outgoing: outgoing,
  dark_fazole_outgoing: { ...darkFazole, background: "#2b2310" },
};

export type ColorMode = "dark" | "light";
export type Brand = "linky" | "fazole";
export type Tone = "neutral" | "accent" | "warning" | "danger" | "info";

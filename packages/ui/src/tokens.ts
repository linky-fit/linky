const c = {
  white: "#ffffff",
  black: "#000000",
  slate50: "#f8fafc",
  slate400: "#94a3b8",
  slate500: "#64748b",
  slate900: "#0f172a",
  slate950: "#020617",
  teal500: "#14b8a6",
  teal700: "#0f766e",
  red500: "#ef4444",
  amber500: "#f59e0b",
  sky400: "#38bdf8",
  violet500: "#8b5cf6",
  ink300: "#b8b0a1",
  ink500: "#6f685b",
  ink750: "#2b2721",
  ink950: "#0a0908",
  gold400: "#d8ae3a",
};

const alpha = (hex: string, opacity: number) =>
  `${hex}${Math.round(opacity * 255)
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

const dark = {
  background: "#070b14",
  backgroundPress: "#313d54",
  surface: "#161e2c",
  surfaceRaised: "#253044",
  neutral: c.slate500,
  neutralSoft: alpha(c.slate400, 0.18),
  bubble: "#1a2332",
  knob: c.slate50,
  color: "#e2e8f0",
  colorStrong: c.slate50,
  colorSubtle: "#cbd5e1",
  colorMuted: c.slate400,
  placeholderColor: c.slate400,
  selectionColor: alpha(c.teal500, 0.4),
  borderColor: alpha(c.slate400, 0.2),
  borderColorHover: alpha(c.slate400, 0.35),
  outlineColor: alpha(c.teal500, 0.4),
  shadowColor: alpha(c.black, 0.4),
  scrim: alpha(c.slate950, 0.7),
  accent: "#2dd4bf",
  accentHover: "#5eead4",
  accentPress: c.teal500,
  onAccent: "#042f2e",
  accentSoft: alpha(c.teal500, 0.18),
  accentText: "#99f6e4",
  danger: "#f87171",
  onDanger: "#450a0a",
  dangerSoft: alpha(c.red500, 0.14),
  dangerText: "#fecaca",
  warning: c.amber500,
  warningSoft: alpha(c.amber500, 0.16),
  warningText: "#fde68a",
  info: c.sky400,
  infoSoft: alpha(c.sky400, 0.16),
  infoText: "#7dd3fc",
  cashu: "#a78bfa",
  onCashu: c.slate950,
  cashuSoft: alpha(c.violet500, 0.18),
  cashuText: "#ddd6fe",
  onchain: c.gold400,
  onOnchain: "#2b1d03",
  onchainSoft: alpha(c.gold400, 0.16),
  onchainText: "#efd88e",
  qrBackground: c.white,
  qrForeground: c.slate950,
  bezel: "#1e293b",
};

export type ThemeColors = typeof dark;

const light: ThemeColors = {
  background: "#f2f4f7",
  backgroundPress: "#d5dde6",
  surface: c.white,
  surfaceRaised: "#e7ecf1",
  neutral: c.slate400,
  neutralSoft: alpha(c.slate500, 0.14),
  bubble: c.white,
  knob: c.white,
  color: c.slate900,
  colorStrong: c.slate950,
  colorSubtle: "#334155",
  colorMuted: "#475569",
  placeholderColor: c.slate500,
  selectionColor: alpha(c.teal500, 0.3),
  borderColor: alpha(c.slate900, 0.12),
  borderColorHover: alpha(c.slate900, 0.25),
  outlineColor: alpha(c.teal500, 0.4),
  shadowColor: alpha(c.slate900, 0.14),
  scrim: alpha(c.slate900, 0.4),
  accent: c.teal700,
  accentHover: "#115e59",
  accentPress: "#134e4a",
  onAccent: c.white,
  accentSoft: alpha(c.teal500, 0.14),
  accentText: "#115e59",
  danger: "#b91c1c",
  onDanger: c.white,
  dangerSoft: alpha(c.red500, 0.12),
  dangerText: "#991b1b",
  warning: "#d97706",
  warningSoft: alpha(c.amber500, 0.16),
  warningText: "#92400e",
  info: "#0284c7",
  infoSoft: alpha("#0ea5e9", 0.12),
  infoText: "#075985",
  cashu: "#6d28d9",
  onCashu: c.white,
  cashuSoft: alpha(c.violet500, 0.14),
  cashuText: "#5b21b6",
  onchain: c.gold400,
  onOnchain: "#2b1d03",
  onchainSoft: alpha("#c4922a", 0.2),
  onchainText: "#6b4d0f",
  qrBackground: c.white,
  qrForeground: c.slate950,
  bezel: c.slate950,
};

const darkFazole: ThemeColors = {
  ...dark,
  background: c.ink950,
  backgroundPress: "#1f1c18",
  surface: "#151310",
  surfaceRaised: c.ink750,
  neutral: c.ink500,
  neutralSoft: alpha(c.ink300, 0.12),
  bubble: "#1f1d1a",
  knob: "#f6f4ef",
  color: "#ebe7df",
  colorStrong: "#f6f4ef",
  colorSubtle: "#d6d0c4",
  colorMuted: "#978e7e",
  placeholderColor: c.ink500,
  selectionColor: alpha(c.gold400, 0.4),
  borderColor: alpha(c.ink300, 0),
  borderColorHover: alpha(c.ink300, 0),
  outlineColor: alpha(c.gold400, 0.6),
  shadowColor: alpha(c.black, 0.5),
  scrim: alpha(c.ink950, 0.74),
  accent: c.gold400,
  accentHover: "#e5c45f",
  accentPress: "#c4922a",
  onAccent: c.ink950,
  accentSoft: alpha(c.gold400, 0.16),
  accentText: "#efd88e",
  warning: "#fb923c",
  warningSoft: alpha("#f97316", 0.14),
  warningText: "#fed7aa",
  infoSoft: alpha(c.sky400, 0.14),
  onCashu: c.ink950,
  onOnchain: c.ink950,
  qrForeground: c.black,
  bezel: c.ink750,
};

const outDim = alpha(c.black, 0.25);
const outSoft = alpha(c.black, 0.15);

const outgoing: ThemeColors = {
  ...dark,
  background: c.teal700,
  backgroundPress: alpha(c.black, 0.3),
  surface: alpha(c.black, 0.18),
  surfaceRaised: outDim,
  neutral: "#99f6e4",
  neutralSoft: outSoft,
  bubble: c.teal700,
  knob: c.white,
  color: c.white,
  colorStrong: c.white,
  colorSubtle: "#f0fdfa",
  colorMuted: "#ccfbf1",
  placeholderColor: "#99f6e4",
  selectionColor: alpha(c.white, 0.3),
  borderColor: alpha(c.white, 0.25),
  borderColorHover: alpha(c.white, 0.4),
  outlineColor: alpha(c.white, 0.6),
  accent: c.white,
  accentHover: "#f0fdfa",
  accentPress: "#ccfbf1",
  onAccent: "#134e4a",
  accentSoft: outSoft,
  accentText: c.white,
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

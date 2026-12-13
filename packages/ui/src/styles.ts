import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Animated,
  BackHandler,
  Dimensions,
  Platform,
  type View,
} from "react-native";
import {
  cancelAnimation,
  makeMutable,
  useAnimatedRef,
  type AnimatedRef,
} from "react-native-reanimated";
import {
  getVariableValue,
  isWeb,
  useTheme,
  type ColorTokens,
  type SpaceTokens,
  type TamaguiElement,
} from "tamagui";
import * as iconSet from "./icon-set";
import {
  border,
  opacity,
  size,
  space,
  typography,
  type TextVariant,
  type Tone,
} from "./tokens";

export const icons = { ...iconSet };
export type IconName = keyof typeof icons;
export type Opt<T> = { [K in keyof T]?: T[K] | undefined };
export type WithLabel = { accessibilityLabel: string };
export type WithOptLabel = Opt<WithLabel>;
export type WithDisabled = Opt<{ disabled: boolean }>;
export type WithTest = Opt<{ testID: string }>;
export type BaseOverlay = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
} & Opt<{ hideTitle: boolean }>;
export type BaseRange = {
  value: number;
  min: number;
  max: number;
  onValueChange: (value: number) => void;
} & Opt<{ step: number; disabled: boolean }>;

export const GroupedSectionContext = createContext(false);
export const nearbyRowGap = space.xs;
export const nearbyRowCapacity = (w: number): number =>
  Math.max(1, Math.floor((w + nearbyRowGap) / (size.row + nearbyRowGap)));

export const clamp = (v: number, min: number, max: number) => {
  "worklet";
  return Math.min(max, Math.max(min, v));
};
export const isText = (v: ReactNode): v is string | number =>
  typeof v === "string" || typeof v === "number";
export const sq = <T>(s: T) => ({ width: s, height: s });
export const pad = (v: SpaceTokens, h: SpaceTokens = v) => ({
  paddingVertical: v,
  paddingHorizontal: h,
});
export const a11y = <R extends string>(role: R, label?: string) => ({
  role,
  "aria-label": label,
});
export const full = { width: "100%", height: "100%" } as const;
export const absFill = { position: "absolute", inset: 0 } as const;
export const dimHover = { hoverStyle: { opacity: opacity.dimmed } } as const;
export const dimPress = { pressStyle: { opacity: opacity.dimmed } } as const;
export const softHover = {
  hoverStyle: { backgroundColor: "$neutralSoft" },
} as const;
export const focusRing = {
  outlineColor: "$outlineColor",
  outlineWidth: border.focus,
  outlineStyle: "solid",
  outlineOffset: border.emphasis,
} as const;

export const tooltipProps = (tooltip: string | undefined) =>
  isWeb && tooltip !== undefined ? { title: tooltip } : {};
export const keepInputFocus = (e: { preventDefault: () => void }) =>
  e.preventDefault();
export const busyControlLabel = (text: ReactNode): { "aria-label"?: string } =>
  Platform.OS !== "web" && isText(text) ? { "aria-label": String(text) } : {};
export const textVariant = (v: TextVariant) =>
  ({
    fontSize: `$${v}`,
    lineHeight: `$${v}`,
    fontWeight: `$${typography.weight[v]}`,
  }) as const;

export const useTokenColor = (token: ColorTokens): string => {
  const themed = useTheme()[token.slice(1)];
  return themed ? getVariableValue(themed) : token;
};
export const useLatest = <T>(value: T) => {
  const ref = useRef(value);
  useLayoutEffect(() => void (ref.current = value));
  return ref;
};
export const useBackClose = (open: boolean, onClose: () => void) => {
  const ref = useLatest(onClose);
  useEffect(() => {
    if (isWeb || !open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      ref.current();
      return true;
    });
    return () => sub.remove();
  }, [ref, open]);
};
export function useWebNoDrag(
  ref: RefObject<TamaguiElement | null>,
  active: boolean,
  opts?: { touchNone?: boolean; onClickCapture?: (e: MouseEvent) => void },
) {
  const optsRef = useLatest(opts);
  useEffect(() => {
    const node = ref.current;
    if (!isWeb || !active || !(node instanceof HTMLElement)) return;
    const prev = optsRef.current?.touchNone ? node.style.touchAction : null;
    if (prev !== null) node.style.touchAction = "none";
    const noDrag = (e: DragEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => optsRef.current?.onClickCapture?.(e);
    node.addEventListener("dragstart", noDrag);
    if (optsRef.current?.onClickCapture)
      node.addEventListener("click", onClick, true);
    return () => {
      if (prev !== null) node.style.touchAction = prev;
      node.removeEventListener("dragstart", noDrag);
      node.removeEventListener("click", onClick, true);
    };
  }, [active, optsRef, ref]);
}
export const springTo = (
  val: Animated.Value,
  toValue: number,
  onDone?: (finished: boolean) => void,
) =>
  Animated.spring(val, {
    toValue,
    speed: 18,
    bounciness: 2,
    useNativeDriver: false,
  }).start(({ finished }) => onDone?.(finished));

const tc = (
  background: ColorTokens,
  color: ColorTokens,
  solid: ColorTokens,
) => ({
  background,
  color,
  solid,
});
export const toneColors: Record<
  Tone,
  { background: ColorTokens; color: ColorTokens; solid: ColorTokens }
> = {
  neutral: tc("$neutralSoft", "$colorSubtle", "$neutral"),
  accent: tc("$accentSoft", "$accentText", "$accent"),
  warning: tc("$warningSoft", "$warningText", "$warning"),
  danger: tc("$dangerSoft", "$dangerText", "$danger"),
  info: tc("$infoSoft", "$infoText", "$info"),
};
export const toneIcons: Record<Tone, IconName> = {
  neutral: "Info",
  accent: "Check",
  warning: "TriangleAlert",
  danger: "CircleAlert",
  info: "Info",
};

export const fieldTrailing = {
  inset: space.md,
  textPadding: (w: number) => w + 2 * space.md,
};
export const fieldStyle = {
  minHeight: "$control",
  ...pad("$md"),
  borderRadius: "$control",
  backgroundColor: "$neutralSoft",
  color: "$color",
  placeholderTextColor: "$placeholderColor",
  selectionColor: "$selectionColor",
  fontFamily: "$body",
  ...textVariant("body"),
  focusStyle: { backgroundColor: "$accentSoft", outlineStyle: "none" },
  focusVisibleStyle: { outlineStyle: "none" },
} as const;

// --- Reveal ---

export interface RevealProgress {
  get(): number;
}
export interface RevealSunk {
  set(value: number): void;
}
export type RevealProps = {
  shown: boolean;
  axis: "x" | "y";
  children: ReactNode;
} & Opt<{
  openProgress: RevealProgress;
  sunk: RevealSunk;
}>;
export function useLastShown(shown: boolean, children: ReactNode): ReactNode {
  const last = useRef(children);
  /* eslint-disable react-hooks/refs -- render that shows children records them */
  if (shown) last.current = children;
  return last.current;
  /* eslint-enable react-hooks/refs */
}

// --- Guided Tour ---

export interface TourTarget {
  top: number;
  left: number;
  width: number;
  height: number;
}
export interface TourTargetRegistry {
  add(name: string, node: object): () => void;
  nodes(name: string): ReadonlyArray<object>;
}
export const makeTourTargetRegistry = (): TourTargetRegistry => {
  const byName = new Map<string, Set<object>>();
  return {
    add(name, node) {
      const nodes = byName.get(name) ?? new Set<object>();
      byName.set(name, nodes.add(node));
      return () => void nodes.delete(node);
    },
    nodes: (name) => [...(byName.get(name) ?? [])],
  };
};
export const TourRegistryContext = createContext<TourTargetRegistry | null>(
  null,
);
export const TourScopeContext = createContext(true);

const measureNode = (node: object): Promise<TourTarget | null> =>
  isWeb
    ? Promise.resolve(
        node instanceof Element
          ? (({ top, left, width, height }) => ({ top, left, width, height }))(
              node.getBoundingClientRect(),
            )
          : null,
      )
    : new Promise((resolve) =>
        "measureInWindow" in node && typeof node.measureInWindow === "function"
          ? node.measureInWindow(
              (left: number, top: number, width: number, height: number) =>
                resolve({ top, left, width, height }),
            )
          : resolve(null),
      );

const TOUR_PAD = 8;
const CARD_TOP = space.huge;
const CARD_BOTTOM = size.row + space.xl;
export const tourCardPlacement = (
  t: TourTarget | null,
  winH: number,
  kbH = 0,
) => {
  const room = winH - kbH;
  const bottom = kbH > 0 ? kbH + space.md : CARD_BOTTOM;
  const below = t !== null && t.top + t.height / 2 > room / 2;
  const free = below
    ? t.top - CARD_TOP - space.md
    : winH - bottom - (t ? t.top + t.height + space.md : CARD_TOP);
  return {
    edge: below ? { top: CARD_TOP } : { bottom },
    maxHeight: clamp(free, room / 2 - CARD_TOP, room / 2),
  };
};

export function useTourTarget(name: string | undefined) {
  const registry = useContext(TourRegistryContext);
  const active = useContext(TourScopeContext);
  const ref = useCallback(
    (node: object | null) =>
      node && registry && active && name ? registry.add(name, node) : undefined,
    [active, name, registry],
  );
  return name && registry ? ref : undefined;
}

const RECT_KEYS = ["top", "left", "width", "height"] as const;
const sameRect = (a: TourTarget | null, b: TourTarget | null) =>
  a === b || (!!a && !!b && RECT_KEYS.every((k) => a[k] === b[k]));

export function useTourTargetRect(name: string | null): TourTarget | null {
  const registry = useContext(TourRegistryContext);
  const [measured, setMeasured] = useState<{
    name: string;
    rect: TourTarget | null;
  } | null>(null);
  useEffect(() => {
    if (!registry || name === null) return;
    let stopped = false;
    let revealed = false;
    const measure = async () => {
      const nodes = registry.nodes(name);
      if (!revealed && nodes[0]) {
        revealed = true;
        if (isWeb && nodes[0] instanceof Element)
          nodes[0].scrollIntoView({ block: "center", inline: "center" });
      }
      const rects = await Promise.all(nodes.map(measureNode));
      if (stopped) return;
      const win = Dimensions.get("window");
      const shown =
        rects
          .filter(
            (r): r is TourTarget =>
              !!r &&
              r.width > 0 &&
              r.height > 0 &&
              r.top < win.height &&
              r.left < win.width &&
              r.top + r.height > 0 &&
              r.left + r.width > 0,
          )
          .sort((a, b) => a.top - b.top || a.left - b.left)[0] ?? null;
      const rect = shown && {
        top: Math.max(shown.top - TOUR_PAD, TOUR_PAD),
        left: Math.max(shown.left - TOUR_PAD, TOUR_PAD),
        width: Math.min(shown.width + TOUR_PAD * 2, win.width - 16),
        height: Math.min(shown.height + TOUR_PAD * 2, win.height - 16),
      };
      setMeasured((cur) =>
        cur?.name === name && sameRect(cur.rect, rect) ? cur : { name, rect },
      );
    };
    void measure();
    const id = setInterval(() => void measure(), 150);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [name, registry]);
  return measured?.name === name ? measured.rect : null;
}

// --- Message Lift & Context Menu Placement ---

export const swipeReplyThreshold = 48;
export const swipeReplySystemEdge = 30;
export const swipeReplySlop = 10;
export const pressedMessageScale = 0.95;
const MAX_OVERDRAG = 16;

export const swipeReplyTravel = (dx: number): number => {
  "worklet";
  if (dx <= 0) return 0;
  if (dx <= swipeReplyThreshold) return dx;
  return (
    swipeReplyThreshold +
    MAX_OVERDRAG * (1 - Math.exp(-(dx - swipeReplyThreshold) / MAX_OVERDRAG))
  );
};

export interface MessageGesturesProps {
  readonly onLongPress?: (() => void) | undefined;
  readonly liftKey?: string | undefined;
  readonly onSwipeReply?: (() => void) | undefined;
  readonly onSwipeArm?: (() => void) | undefined;
  readonly children: (slot: {
    readonly renderBubble: (content: ReactNode) => ReactNode;
  }) => ReactNode;
}

export type MessageLiftPoint = Readonly<{ x: number; y: number }>;
export type MessageLiftFrame = MessageLiftPoint &
  Readonly<{ width: number; height: number }>;
export type MessageLiftHold = Readonly<{
  id: number;
  liftKey: string;
  bubble: MessageLiftFrame;
  row: MessageLiftFrame;
  origin: MessageLiftPoint;
  host: Readonly<{
    pageX: number;
    pageY: number;
    width: number;
    height: number;
  }>;
}>;
export type MessageLiftSource = Readonly<{
  hold: MessageLiftHold;
  row: AnimatedRef<View>;
}>;
export type MessageLiftFinger = MessageLiftPoint &
  Readonly<{ down: boolean; canceled: boolean }>;

export function useMessageLift() {
  const hostView = useAnimatedRef<View>();
  const [lift] = useState(() => ({
    hostView,
    frameOffsetY: makeMutable(0),
    active: makeMutable(false),
    progress: makeMutable(0),
    source: makeMutable<MessageLiftSource | null>(null),
    liftedKey: makeMutable<string | null>(null),
    finger: makeMutable<MessageLiftFinger | null>(null),
    swipeAnchor: makeMutable<MessageLiftPoint | null>(null),
    swipeTravel: makeMutable(0),
    swipeArmed: makeMutable(false),
  }));
  useEffect(
    () => () => {
      cancelAnimation(lift.progress);
      cancelAnimation(lift.swipeTravel);
    },
    [lift],
  );
  return lift;
}
export type MessageLift = Readonly<ReturnType<typeof useMessageLift>>;
export const MessageLiftContext = createContext<MessageLift | null>(null);

const MENU_GAP = space.sm;
const MENU_PAD = space.xs;
const EMOJI_GAP = space.xxs;
const MENU_ITEM = size.control;
const REACH_ABOVE = 20;
export const messageContextMenuReactionsHeight = MENU_ITEM + 2 * MENU_PAD;
export const messageContextMenuWidth = size.qr;

export const placeMessageContextMenu = (p: {
  anchor: MessageLiftFrame;
  screenHeight: number;
  safeTop: number;
  safeBottom: number;
  reactionsHeight: number;
  menuHeight: number;
}) => {
  const top =
    p.safeTop +
    MENU_GAP +
    (p.reactionsHeight > 0 ? p.reactionsHeight + MENU_GAP : 0);
  const bottom = p.screenHeight - p.safeBottom - 2 * MENU_GAP - p.menuHeight;
  const previewHeight = clamp(p.anchor.height, 0, Math.max(0, bottom - top));
  return {
    previewTop: clamp(p.anchor.y, top, bottom - previewHeight),
    previewHeight,
  };
};

export const layoutMessageContextMenu = (p: {
  hold: MessageLiftHold;
  side: "start" | "end";
  reactionCount: number;
  actionCount: number;
  windowHeight: number;
  safeTop: number;
  safeBottom: number;
}) => {
  const { host, bubble } = p.hold;
  const reactionsHeight =
    p.reactionCount > 0 ? messageContextMenuReactionsHeight : 0;
  const menuHeight =
    p.actionCount > 0 ? p.actionCount * MENU_ITEM + 2 * MENU_PAD : 0;
  const { previewTop, previewHeight } = placeMessageContextMenu({
    anchor: p.hold.row,
    screenHeight: host.height,
    safeTop: Math.max(0, p.safeTop - host.pageY),
    safeBottom: Math.max(
      0,
      host.pageY + host.height - (p.windowHeight - p.safeBottom),
    ),
    reactionsHeight,
    menuHeight,
  });
  const along = (w: number) =>
    clamp(
      p.side === "end" ? bubble.x + bubble.width - w : bubble.x,
      MENU_GAP,
      host.width - w - MENU_GAP,
    );
  const rW =
    p.reactionCount * MENU_ITEM +
    (p.reactionCount - 1) * EMOJI_GAP +
    2 * MENU_PAD;
  return {
    previewTop,
    previewHeight,
    reactions:
      p.reactionCount > 0
        ? {
            x: along(rW),
            y: previewTop - MENU_GAP - reactionsHeight,
            width: rW,
            height: reactionsHeight,
          }
        : null,
    actions:
      p.actionCount > 0
        ? {
            x: along(messageContextMenuWidth),
            y: previewTop + previewHeight + MENU_GAP,
            width: messageContextMenuWidth,
            height: menuHeight,
          }
        : null,
  };
};

export type MessageContextMenuTarget = Readonly<{
  kind: "reaction" | "action";
  index: number;
}>;
export const sameMessageContextMenuTarget = (
  a: MessageContextMenuTarget | null,
  b: MessageContextMenuTarget | null,
) => {
  "worklet";
  return a?.kind === b?.kind && a?.index === b?.index;
};
export const messageContextMenuTargetAt = (p: {
  point: MessageLiftPoint;
  reactions: MessageLiftFrame | null;
  reactionCount: number;
  actions: MessageLiftFrame | null;
  actionCount: number;
}): MessageContextMenuTarget | null => {
  "worklet";
  const hit = (f: number, v: number, l: number) => v >= f && v < f + l;
  const { point: pt, reactions: r, actions: a } = p;
  if (a && hit(a.x, pt.x, a.width) && hit(a.y, pt.y, a.height)) {
    const i = Math.floor((pt.y - a.y - MENU_PAD) / MENU_ITEM);
    return i >= 0 && i < p.actionCount ? { kind: "action", index: i } : null;
  }
  if (
    r &&
    hit(r.x, pt.x, r.width) &&
    hit(r.y - REACH_ABOVE, pt.y, REACH_ABOVE + r.height + MENU_GAP)
  ) {
    const i = Math.floor(
      (pt.x - r.x - MENU_PAD + EMOJI_GAP / 2) / (MENU_ITEM + EMOJI_GAP),
    );
    return { kind: "reaction", index: clamp(i, 0, p.reactionCount - 1) };
  }
  return null;
};

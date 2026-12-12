import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Animated, PanResponder } from "react-native";
import { isWeb, View, type TamaguiElement } from "tamagui";
import { Icon, type IconName } from "./icons";
import { Center, Text } from "./layout";
import { toneColors } from "./styles";
import { space, type Tone } from "./tokens";

export interface SwipeAction {
  icon: IconName;
  label: string;
  tone: Tone;
  onTrigger: () => void;
}
export interface SwipeRowProps {
  swipeLeft?: SwipeAction | undefined;
  swipeRight?: SwipeAction | undefined;
  children: ReactNode;
  testID?: string | undefined;
}

const REVEAL_W = 88;
const TILE_GAP = space.sm;
type Side = "left" | "right";
let activeClose: (() => void) | null = null;

export function SwipeRow(p: SwipeRowProps) {
  const [offset] = useState(() => new Animated.Value(0));
  const [revealed, setRevealed] = useState<Side | null>(null);
  const [open, setOpen] = useState<Side | null>(null);
  const [armed, setArmed] = useState(false);
  const st = useRef<{
    width: number;
    left: SwipeAction | undefined;
    right: SwipeAction | undefined;
    swiped: boolean;
    openSide: Side | null;
  }>({
    width: 360,
    left: p.swipeLeft,
    right: p.swipeRight,
    swiped: false,
    openSide: null,
  });
  useLayoutEffect(() => {
    st.current.left = p.swipeLeft;
    st.current.right = p.swipeRight;
  }, [p.swipeLeft, p.swipeRight]);
  const frame = useRef<TamaguiElement>(null);
  const actionArea = useRef<TamaguiElement>(null);

  const api = useMemo(() => {
    const rest = (s: Side | null) =>
      s === "left" ? -REVEAL_W : s === "right" ? REVEAL_W : 0;
    const clamp = (dx: number) => {
      const lim = 0.6 * st.current.width;
      const tot = rest(st.current.openSide) + dx;
      const side: Side | null = tot < 0 ? "left" : tot > 0 ? "right" : null;
      if (!side || !st.current[side]) return { side: null, x: 0, trig: false };
      const x = Math.max(-lim, Math.min(lim, tot));
      return {
        side,
        x,
        trig: Math.abs(x) >= Math.max(0.4 * st.current.width, 1.5 * REVEAL_W),
      };
    };
    const settle = (side: Side | null) => {
      if (side) activeClose = close;
      else if (activeClose === close) activeClose = null;
      st.current.openSide = side;
      setOpen(side);
      setArmed(false);
      if (side) setRevealed(side);
      Animated.spring(offset, {
        toValue: rest(side),
        speed: 18,
        bounciness: 2,
        useNativeDriver: false,
      }).start(({ finished }) => {
        if (finished && !st.current.openSide) setRevealed(null);
      });
    };
    const close = () => settle(null);
    return {
      close,
      move: (dx: number) => {
        if (activeClose && activeClose !== close) activeClose();
        activeClose = close;
        const r = clamp(dx);
        offset.setValue(r.x);
        setRevealed(r.side);
        setArmed(r.trig);
      },
      release: (dx: number) => {
        const r = clamp(dx);
        if (r.side && r.trig) {
          settle(null);
          st.current[r.side]?.onTrigger();
        } else {
          settle(r.side && Math.abs(r.x) >= REVEAL_W / 2 ? r.side : null);
        }
      },
      runOpen: () => {
        const side = st.current.openSide;
        settle(null);
        if (side) st.current[side]?.onTrigger();
      },
    };
  }, [offset]);

  useEffect(
    () => () => {
      if (activeClose === api.close) activeClose = null;
    },
    [api],
  );

  useEffect(() => {
    const node = frame.current;
    if (!isWeb || !(node instanceof HTMLElement)) return;
    const swallow = (e: MouseEvent) => {
      const onAct =
        actionArea.current instanceof Node &&
        e.target instanceof Node &&
        actionArea.current.contains(e.target);
      if (st.current.swiped) st.current.swiped = false;
      else if (st.current.openSide && !onAct) api.close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const noDrag = (e: DragEvent) => e.preventDefault();
    node.addEventListener("click", swallow, true);
    node.addEventListener("dragstart", noDrag);
    return () => {
      node.removeEventListener("click", swallow, true);
      node.removeEventListener("dragstart", noDrag);
    };
  }, [api]);

  useEffect(() => {
    const node = frame.current;
    if (!isWeb || !open || !(node instanceof Node)) return;
    const closeOut = (e: Event) => {
      if (e.target instanceof Node && !node.contains(e.target)) api.close();
    };
    document.addEventListener("pointerdown", closeOut, true);
    return () => document.removeEventListener("pointerdown", closeOut, true);
  }, [open, api]);

  const responder = useMemo(() => {
    const horiz = (dx: number, dy: number) =>
      Math.abs(dx) > 10 && Math.abs(dx) > 2 * Math.abs(dy);
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => horiz(g.dx, g.dy),
      onMoveShouldSetPanResponderCapture: (_e, g) => horiz(g.dx, g.dy),
      onPanResponderGrant: () => {
        st.current.swiped = true;
      },
      onPanResponderMove: (_e, g) => api.move(g.dx),
      onPanResponderRelease: (_e, g) => {
        api.release(g.dx);
        setTimeout(() => {
          st.current.swiped = false;
        }, 0);
      },
      onPanResponderTerminate: () => {
        st.current.swiped = false;
        api.release(0);
      },
    });
  }, [api]);

  const tileW = useMemo(
    () => ({
      right: offset.interpolate({
        inputRange: [TILE_GAP, TILE_GAP + 1],
        outputRange: [0, 1],
        extrapolateLeft: "clamp",
        extrapolateRight: "extend",
      }),
      left: offset.interpolate({
        inputRange: [-TILE_GAP - 1, -TILE_GAP],
        outputRange: [1, 0],
        extrapolateLeft: "extend",
        extrapolateRight: "clamp",
      }),
    }),
    [offset],
  );

  const action =
    revealed === "left"
      ? p.swipeLeft
      : revealed === "right"
        ? p.swipeRight
        : null;
  const fg = armed ? "$background" : action && toneColors[action.tone].color;
  return (
    <View
      ref={frame}
      testID={p.testID}
      position="relative"
      overflow="hidden"
      marginHorizontal={-space.md}
      onLayout={(e) => {
        st.current.width = e.nativeEvent.layout.width || 360;
      }}
    >
      {revealed && action && fg ? (
        <Animated.View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            [revealed === "left" ? "right" : "left"]: 0,
            width: tileW[revealed],
          }}
        >
          <Center
            ref={actionArea}
            flex={1}
            overflow="hidden"
            borderRadius="$control"
            backgroundColor={
              armed
                ? toneColors[action.tone].color
                : toneColors[action.tone].background
            }
            cursor={open ? "pointer" : undefined}
            onPress={open ? api.runOpen : undefined}
            aria-hidden
          >
            <Icon name={action.icon} size="sm" color={fg} />
            <Text variant="caption" color={fg} numberOfLines={1}>
              {action.label}
            </Text>
          </Center>
        </Animated.View>
      ) : null}
      <Animated.View
        {...responder.panHandlers}
        style={{ transform: [{ translateX: offset }] }}
      >
        <View paddingHorizontal="$md">{p.children}</View>
      </Animated.View>
    </View>
  );
}

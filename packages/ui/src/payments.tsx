import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, StyleSheet } from "react-native";
import QRCodeSvg from "react-native-qrcode-svg";
import {
  getVariableValue,
  isWeb,
  Portal,
  useTheme,
  View,
  type TamaguiElement,
} from "tamagui";
import { Button, Pressable, Spinner } from "./controls";
import { Avatar } from "./display";
import { Icon, type IconName } from "./icons";
import { Caption, Center, Circle, Row, Stack, Text } from "./layout";
import { SafeAreaTop } from "./safe-area-edges";
import { tooltipProps } from "./styles";
import { duration, enterScale, shadow, size as sizes, space } from "./tokens";

export type KeypadKey =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "."
  | "C"
  | "⌫";
export interface KeypadProps {
  accessibilityLabel: string;
  onKeyPress: (key: KeypadKey) => void;
  decimal?: boolean | undefined;
  disabled?: boolean | undefined;
  labels: { clear: string; decimal: string; delete: string };
}

export function Keypad(p: KeypadProps) {
  const rows: readonly (readonly KeypadKey[])[] = [
    ["1", "2", "3"],
    ["4", "5", "6"],
    ["7", "8", "9"],
    [p.decimal ? "." : "C", "0", "⌫"],
  ];
  const labelFor: Partial<Record<KeypadKey, string>> = {
    C: p.labels.clear,
    ".": p.labels.decimal,
    "⌫": p.labels.delete,
  };
  return (
    <Stack role="group" aria-label={p.accessibilityLabel} gap="$xs">
      {rows.map((keys) => (
        <Row key={keys.join("")} gap="$xs">
          {keys.map((k) => (
            <Button
              key={k}
              variant="ghost"
              flex={1}
              minHeight="$row"
              borderRadius="$card"
              disabled={p.disabled}
              aria-label={labelFor[k] ?? k}
              onPress={() => p.onKeyPress(k)}
            >
              {k === "⌫" ? (
                <Icon name="Delete" size="lg" color="$colorSubtle" />
              ) : (
                <Text
                  variant="display"
                  fontWeight="$semibold"
                  color={k === "C" ? "$colorMuted" : "$colorStrong"}
                >
                  {k === "." ? p.labels.decimal : k}
                </Text>
              )}
            </Button>
          ))}
        </Row>
      ))}
    </Stack>
  );
}

export interface QRCodeProps {
  value: string;
  accessibilityLabel: string;
  onPress?: (() => void) | undefined;
  testID?: string | undefined;
  badge?: IconName | undefined;
  tooltip?: string | undefined;
}
export function QRCode(p: QRCodeProps) {
  const theme = useTheme();
  const Frame = p.onPress ? Pressable : View;
  return (
    <Frame
      testID={p.testID}
      role={p.onPress ? "button" : "img"}
      aria-label={p.accessibilityLabel}
      {...tooltipProps(p.tooltip)}
      onPress={p.onPress}
      position="relative"
      padding="$lg"
      borderRadius="$card"
      backgroundColor="$qrBackground"
      alignSelf="center"
    >
      <QRCodeSvg
        value={p.value}
        size={sizes.qr}
        color={getVariableValue(theme.qrForeground)}
        backgroundColor={getVariableValue(theme.qrBackground)}
        ecl={p.badge ? "H" : "M"}
      />
      {p.badge ? (
        <Center position="absolute" inset={0} pointerEvents="none">
          <Circle size="$controlLg" backgroundColor="$qrBackground">
            <Circle size="$iconXl" backgroundColor="$qrForeground">
              <Icon name={p.badge} color="$qrBackground" />
            </Circle>
          </Circle>
        </Center>
      ) : null}
    </Frame>
  );
}

export interface PaymentBannerProps {
  title: string;
  amount?: string | undefined;
  unit?: string | undefined;
  avatar?: { name: string; uri?: string | undefined } | undefined;
  direction?: "in" | "out" | undefined;
  pending?: boolean | undefined;
  contained?: boolean | undefined;
  onDismiss?: (() => void) | undefined;
}

const EXIT = 120;
const hostStyle = StyleSheet.create({
  box: { pointerEvents: "box-none", width: "100%", alignItems: "center" },
});

export function PaymentBanner(p: PaymentBannerProps) {
  const dismiss = p.pending ? undefined : p.onDismiss;
  const [offset] = useState(() => new Animated.Value(0));
  const st = useRef({ dismiss, swiped: false, dismissing: false });
  useLayoutEffect(() => {
    st.current.dismiss = dismiss;
  }, [dismiss]);
  const card = useRef<TamaguiElement>(null);

  useEffect(() => {
    if (!dismiss) {
      st.current.dismissing = st.current.swiped = false;
      offset.stopAnimation();
      offset.setValue(0);
    }
    const node = card.current;
    if (!dismiss || !isWeb || !(node instanceof HTMLElement)) return;
    const prev = node.style.touchAction;
    node.style.touchAction = "none";
    const stop = (e: DragEvent) => e.preventDefault();
    node.addEventListener("dragstart", stop);
    return () => {
      node.style.touchAction = prev;
      node.removeEventListener("dragstart", stop);
    };
  }, [dismiss, offset]);

  const opacity = useMemo(
    () =>
      offset.interpolate({
        inputRange: [-EXIT, 0],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
    [offset],
  );
  const responder = useMemo(() => {
    const up = (dy: number, dx: number) =>
      Boolean(st.current.dismiss) &&
      !st.current.dismissing &&
      dy < -8 &&
      Math.abs(dy) > Math.abs(dx);
    const springBack = () =>
      Animated.spring(offset, {
        toValue: 0,
        speed: 18,
        bounciness: 2,
        useNativeDriver: false,
      }).start();
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => up(g.dy, g.dx),
      onMoveShouldSetPanResponderCapture: (_e, g) => up(g.dy, g.dx),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        st.current.swiped = true;
        offset.stopAnimation();
      },
      onPanResponderMove: (_e, g) => offset.setValue(Math.min(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        setTimeout(() => {
          st.current.swiped = false;
        }, 0);
        if (
          !st.current.dismiss ||
          !(g.dy <= -32 || (g.dy < -8 && g.vy <= -0.4))
        )
          return springBack();
        st.current.dismissing = true;
        Animated.timing(offset, {
          toValue: -EXIT,
          duration: duration.fast,
          useNativeDriver: false,
        }).start(({ finished }) => {
          if (finished && st.current.dismissing) st.current.dismiss?.();
        });
      },
      onPanResponderTerminate: () => {
        st.current.swiped = false;
        if (!st.current.dismissing) springBack();
      },
    });
  }, [offset]);

  const Frame = dismiss ? Pressable : Row;
  const out = p.direction === "out";
  const swipeable = (
    <Animated.View
      {...responder.panHandlers}
      {...(isWeb ? { onClickCapture: undefined } : {})}
      style={[hostStyle.box, { transform: [{ translateY: offset }], opacity }]}
    >
      <Frame
        ref={card}
        role="status"
        aria-live="assertive"
        cursor={dismiss ? "pointer" : "default"}
        pointerEvents="auto"
        onPress={
          dismiss
            ? () => {
                if (st.current.swiped) st.current.swiped = false;
                else if (!st.current.dismissing) dismiss();
              }
            : undefined
        }
        width="100%"
        maxWidth="$sheetWidth"
        gap="$md"
        alignItems="center"
        paddingVertical="$md"
        paddingHorizontal="$lg"
        borderRadius="$card"
        backgroundColor="$surface"
        boxShadow={shadow.floating}
        transition="slow"
        enterStyle={{ opacity: 0, y: -space.huge }}
      >
        <View position="relative">
          {p.avatar ? (
            <Avatar name={p.avatar.name} uri={p.avatar.uri} size="md" raised />
          ) : (
            <Circle
              size="$avatar"
              backgroundColor={p.pending ? "$neutralSoft" : "$accentSoft"}
            >
              <Icon
                name={
                  p.pending
                    ? p.direction === "in"
                      ? "ArrowDown"
                      : "ArrowUp"
                    : "Check"
                }
                size="lg"
                color={p.pending ? "$warning" : "$accent"}
              />
            </Circle>
          )}
          {p.pending ? (
            <Circle
              key="pending"
              position="absolute"
              right={-space.xs}
              bottom={-space.xs}
              size="$iconLg"
              backgroundColor="$surface"
            >
              <Spinner />
            </Circle>
          ) : p.direction ? (
            <Circle
              key={p.direction}
              position="absolute"
              right={-space.xs}
              bottom={-space.xs}
              size="$iconLg"
              backgroundColor="$surface"
              transition="slow"
              enterStyle={{ opacity: 0, scale: enterScale.pop }}
            >
              <Circle
                size="$icon"
                backgroundColor={out ? "$warning" : "$accent"}
              >
                <Icon
                  name={out ? "ArrowUp" : "ArrowDown"}
                  size="sm"
                  color={out ? "$onOnchain" : "$onAccent"}
                />
              </Circle>
            </Circle>
          ) : null}
        </View>
        <Stack flex={1} gap="$none">
          <Text variant="label" numberOfLines={2}>
            {p.title}
          </Text>
          {p.avatar?.name ? (
            <Caption numberOfLines={1}>{p.avatar.name}</Caption>
          ) : null}
        </Stack>
        {p.amount ? (
          <Row gap="$xs" alignItems="baseline" flexShrink={0}>
            <Text
              variant="title"
              color="$colorStrong"
              fontVariant={["tabular-nums"]}
            >
              {p.amount}
            </Text>
            {p.unit ? <Caption>{p.unit}</Caption> : null}
          </Row>
        ) : null}
      </Frame>
    </Animated.View>
  );
  const banner = (
    <View
      position="absolute"
      top={0}
      left={0}
      right={0}
      zIndex="$overlay"
      alignItems="center"
      padding="$md"
      pointerEvents="box-none"
    >
      {p.contained ? swipeable : <SafeAreaTop>{swipeable}</SafeAreaTop>}
    </View>
  );
  return p.contained ? banner : <Portal zIndex="$overlay">{banner}</Portal>;
}

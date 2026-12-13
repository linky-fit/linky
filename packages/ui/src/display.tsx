import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWindowDimensions } from "react-native";
import { SvgXml } from "react-native-svg";
import {
  Image,
  isWeb,
  styled,
  View,
  type ColorTokens,
  type TamaguiElement,
} from "tamagui";
import { IndicatorDot, Pressable } from "./controls";
import { Icon, type IconName, type IconSize } from "./icons";
import { Caption, Circle, Row, Stack, Text } from "./layout";
import { toneColors } from "./styles";
import {
  border,
  space,
  typography,
  type TextVariant,
  type Tone,
} from "./tokens";

const svgCache = new Map<string, string>();
const svgPending = new Map<string, Promise<string>>();
const fetchSvg = (uri: string): Promise<string> => {
  const hit = svgCache.get(uri);
  if (hit !== undefined) return Promise.resolve(hit);
  const existing = svgPending.get(uri);
  if (existing !== undefined) return existing;
  const p = fetch(uri)
    .then((r) => {
      if (!r.ok) throw new Error(`${uri}: ${r.status}`);
      return r.text();
    })
    .then((text) => {
      if (svgCache.size >= 200) {
        const oldest = svgCache.keys().next().value;
        if (oldest !== undefined) svgCache.delete(oldest);
      }
      svgCache.set(uri, text);
      return text;
    })
    .finally(() => {
      if (svgPending.get(uri) === p) svgPending.delete(uri);
    });
  svgPending.set(uri, p);
  return p;
};
const isSvgUri = (uri: string) => {
  try {
    return /(\.|\/)svg$/iu.test(new URL(uri).pathname);
  } catch {
    return false;
  }
};

function SvgPhoto({ uri, onError }: { uri: string; onError: () => void }) {
  const cached = svgCache.get(uri);
  const [loaded, setLoaded] = useState<{ uri: string; xml: string } | null>(
    null,
  );
  const errRef = useRef(onError);
  useEffect(() => {
    errRef.current = onError;
  });
  useEffect(() => {
    if (svgCache.has(uri)) return;
    let alive = true;
    fetchSvg(uri).then(
      (xml) => alive && setLoaded({ uri, xml }),
      () => alive && errRef.current(),
    );
    return () => {
      alive = false;
    };
  }, [uri]);
  return (
    <SvgXml
      xml={cached ?? (loaded?.uri === uri ? loaded.xml : null)}
      width="100%"
      height="100%"
    />
  );
}

const avatarSizes = {
  xs: { box: "$iconLg", text: "caption", icon: "sm" },
  sm: { box: "$controlSm", text: "caption", icon: "sm" },
  md: { box: "$avatar", text: "label", icon: "lg" },
  lg: { box: "$hero", text: "display", icon: "xl" },
} as const satisfies Record<
  string,
  { box: `$${string}`; text: TextVariant; icon: IconSize }
>;
export type AvatarSize = keyof typeof avatarSizes;

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((s) => Array.from(s)[0] ?? "")
    .join("")
    .toUpperCase() || "?";
const initialsTones: readonly Tone[] = ["accent", "info", "warning", "danger"];
const initialsTone = (name: string): Tone => {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) | 0;
  return initialsTones[Math.abs(h) % initialsTones.length] ?? "accent";
};

export interface AvatarProps {
  name: string;
  uri?: string | undefined;
  size?: AvatarSize | undefined;
  indicator?: Tone | undefined;
  fallback?: string | undefined;
  icon?: IconName | undefined;
  tone?: Tone | undefined;
  onError?: ((uri: string) => void) | undefined;
  raised?: boolean | undefined;
}
export function Avatar(p: AvatarProps) {
  const size = p.size ?? "md";
  const dim = avatarSizes[size];
  const [failed, setFailed] = useState<string>();
  const { uri } = p;
  const showPhoto = uri !== undefined && uri !== failed;
  const glyph = p.fallback ?? (size === "xs" ? null : initials(p.name));
  const tint = toneColors[p.tone ?? initialsTone(p.name)];
  const onErr = () => {
    if (!uri) return;
    setFailed(uri);
    p.onError?.(uri);
  };
  return (
    <View position="relative" flexShrink={0} role="img" aria-label={p.name}>
      <Circle
        size={dim.box}
        overflow="hidden"
        backgroundColor={
          showPhoto
            ? p.raised
              ? "$surfaceRaised"
              : "$surface"
            : tint.background
        }
      >
        {showPhoto ? (
          !isWeb && isSvgUri(uri) ? (
            <SvgPhoto uri={uri} onError={onErr} />
          ) : (
            <Image
              src={uri}
              width="100%"
              height="100%"
              objectFit="cover"
              aria-hidden
              onError={onErr}
            />
          )
        ) : p.icon ? (
          <Icon name={p.icon} size={dim.icon} color={tint.color} />
        ) : glyph === null ? null : (
          <Text variant={dim.text} bold color={tint.color}>
            {glyph}
          </Text>
        )}
      </Circle>
      {p.indicator ? <IndicatorDot tone={p.indicator} /> : null}
    </View>
  );
}

export interface AvatarGroupProps {
  people: readonly Pick<AvatarProps, "name" | "uri">[];
  max?: number | undefined;
  size?: AvatarSize | undefined;
}
const AvatarRing = styled(View, {
  borderRadius: "$pill",
  padding: border.emphasis,
  backgroundColor: "$background",
});
export function AvatarGroup(p: AvatarGroupProps) {
  const max = p.max ?? 5;
  const size = p.size ?? "sm";
  const hidden = p.people.length - max;
  return (
    <Row gap="$none">
      {p.people.slice(0, max).map((person, i) => (
        <AvatarRing
          key={`${i}-${person.name}`}
          marginLeft={i === 0 ? space.none : -space.md}
        >
          <Avatar name={person.name} uri={person.uri} size={size} raised />
        </AvatarRing>
      ))}
      {hidden > 0 ? (
        <AvatarRing marginLeft={-space.md}>
          <Circle size={avatarSizes[size].box} backgroundColor="$surfaceRaised">
            <Text variant="caption" bold color="$colorSubtle">
              +{hidden}
            </Text>
          </Circle>
        </AvatarRing>
      ) : null}
    </Row>
  );
}

export interface StatusDotProps {
  tone: Tone;
  accessibilityLabel: string;
  testID?: string | undefined;
}
export const StatusDot = (p: StatusDotProps) => (
  <Circle
    role="img"
    aria-label={p.accessibilityLabel}
    testID={p.testID}
    size="$dot"
    flexShrink={0}
    backgroundColor={toneColors[p.tone].solid}
  />
);

export interface PillProps {
  label: string;
  hint?: string | undefined;
  leading?: ReactNode;
  tone?: Tone | undefined;
  size?: "sm" | "md" | undefined;
  onPress?: (() => void) | undefined;
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
}
function PillFrame(
  p: Omit<PillProps, "tone"> & {
    colors: { background: ColorTokens; color: ColorTokens };
  },
) {
  const Frame = p.onPress ? Pressable : Row;
  const sm = p.size === "sm";
  return (
    <Frame
      testID={p.testID}
      onPress={p.onPress}
      aria-label={p.accessibilityLabel}
      alignSelf="flex-start"
      $platform-web={{ display: "inline-flex" }}
      gap="$xs"
      minHeight={sm ? "$none" : "$controlSm"}
      paddingHorizontal={sm ? "$sm" : "$md"}
      paddingVertical={sm ? "$xxs" : "$none"}
      borderRadius="$pill"
      backgroundColor={p.colors.background}
    >
      {p.leading}
      <Text
        variant={sm ? "caption" : "label"}
        bold
        color={p.colors.color}
        numberOfLines={1}
        flexShrink={1}
      >
        {p.label}
      </Text>
      {p.hint ? (
        <Text
          variant="caption"
          color={p.colors.color}
          numberOfLines={1}
          flexShrink={1}
        >
          {p.hint}
        </Text>
      ) : null}
    </Frame>
  );
}

export const Pill = ({ tone = "accent", ...rest }: PillProps) => (
  <PillFrame {...rest} colors={toneColors[tone]} />
);

export type PaymentRail = "cashu" | "onchain";
const railStyles = {
  cashu: {
    icon: "Bean",
    solid: { background: "$cashu", color: "$onCashu" },
    soft: { background: "$cashuSoft", color: "$cashuText" },
  },
  onchain: {
    icon: "Bitcoin",
    solid: { background: "$onchain", color: "$onOnchain" },
    soft: { background: "$onchainSoft", color: "$onchainText" },
  },
} as const satisfies Record<
  PaymentRail,
  {
    icon: IconName;
    solid: { background: ColorTokens; color: ColorTokens };
    soft: { background: ColorTokens; color: ColorTokens };
  }
>;
export interface RailPillProps extends Pick<
  PillProps,
  "label" | "hint" | "size" | "onPress" | "testID"
> {
  rail: PaymentRail;
  emphasis?: "solid" | "soft" | undefined;
  accessibilityLabel?: string | undefined;
}
export function RailPill({ rail, emphasis = "soft", ...rest }: RailPillProps) {
  const s = railStyles[rail];
  const colors = s[emphasis];
  return (
    <PillFrame
      {...rest}
      colors={colors}
      leading={<Icon name={s.icon} size="sm" color={colors.color} />}
    />
  );
}

export interface AmountProps {
  value: string;
  unit?: string | undefined;
  caption?: string | undefined;
  size?: "md" | "lg" | "xl" | undefined;
}
const amountSpec = {
  md: { main: "display", unit: "label" },
  lg: { main: "amount", unit: "title" },
  xl: { main: "headline", unit: "display" },
} as const satisfies Record<
  NonNullable<AmountProps["size"]>,
  { main: TextVariant; unit: TextVariant }
>;
const scaledText = (v: TextVariant, s: number) => ({
  fontSize: typography.size[v] * s,
  lineHeight: typography.lineHeight[v] * s,
});

export function Amount(p: AmountProps) {
  const { main, unit: uVar } = amountSpec[p.size ?? "lg"];
  const ref = useRef<TamaguiElement>(null);
  const { width } = useWindowDimensions();
  const key = `${main}:${p.value} ${p.unit ?? ""}@${width}`;
  const [fit, setFit] = useState({ key, scale: 1 });
  const scale = fit.key === key ? fit.scale : 1;
  const shrink = useCallback(() => {
    const node = ref.current;
    if (
      isWeb &&
      node instanceof HTMLElement &&
      node.clientWidth > 0 &&
      node.scrollWidth > node.clientWidth
    ) {
      setFit({ key, scale: (scale * node.clientWidth) / node.scrollWidth });
    }
  }, [key, scale]);
  useLayoutEffect(shrink, [shrink]);
  return (
    <Stack gap="$xs" alignItems="center" maxWidth="100%">
      <Text
        ref={ref}
        onLayout={shrink}
        variant={main}
        {...scaledText(main, scale)}
        numberOfLines={1}
        adjustsFontSizeToFit
        color="$colorStrong"
        textAlign="center"
        fontVariant={["tabular-nums"]}
      >
        {p.value}
        {p.unit ? (
          <Text
            variant={uVar}
            {...scaledText(uVar, scale)}
            fontWeight="$semibold"
            color="$colorMuted"
          >
            {` ${p.unit}`}
          </Text>
        ) : null}
      </Text>
      {p.caption ? <Caption textAlign="center">{p.caption}</Caption> : null}
    </Stack>
  );
}

import type { ReactNode } from "react";
import { View } from "tamagui";
import { Pressable } from "./controls";
import { Avatar } from "./display";
import { Icon } from "./icons";
import { Row, ScrollView, Text } from "./layout";
import { focusRing, focusRingInset, toneColors } from "./styles";
import { nearbyRowGap as rowGap } from "./nearby-layout";
import { border, opacity, space, typography } from "./tokens";

export type NearbyBadgeTone = "accent" | "info" | "neutral";

/** A short tag on the avatar ring, e.g. the owner's trade or how they were found. */
export interface NearbyBadge {
  label: string;
  tone: NearbyBadgeTone;
  /** Let the badge widen its avatar slot in a scrolling row. */
  fitContent?: boolean;
}

const badgeHeight = typography.lineHeight.caption + 2 * border.emphasis;

export type NearbyAvatarProps = {
  name: string;
  imageUrl?: string | undefined;
  /** Short text under the circle, e.g. a first name or "You". */
  label?: string | undefined;
  /** Rings the user's own avatar in a quieter color than the contacts'. */
  isSelf?: boolean | undefined;
  onPress: () => void;
  badge?: NearbyBadge | undefined;
  /** Defaults to the name followed by the badge. */
  accessibilityLabel?: string | undefined;
};

/** One person in a `NearbyRow`: a ringed avatar with an optional badge on the ring. */
export function NearbyAvatar({
  name,
  imageUrl,
  label,
  isSelf = false,
  badge,
  onPress,
  accessibilityLabel,
}: NearbyAvatarProps) {
  return (
    <Pressable
      onPress={onPress}
      aria-label={
        accessibilityLabel ?? (badge ? `${name}, ${badge.label}` : name)
      }
      flexDirection="column"
      width={badge?.fitContent ? "auto" : "$row"}
      minWidth="$row"
      flexShrink={0}
      pressStyle={{ opacity: opacity.dimmed }}
      // Closer than usual, to fit in the row's padding.
      focusVisibleStyle={{ ...focusRing, outlineOffset: border.hairline }}
    >
      <View
        padding="$xxs"
        borderRadius="$pill"
        borderWidth={border.emphasis}
        borderColor={isSelf ? "$neutral" : "$accent"}
      >
        <Avatar name={name} uri={imageUrl} />
      </View>
      {/* Keep the space even without a badge so names line up. */}
      <View
        height={badgeHeight}
        marginTop={-space.sm}
        marginHorizontal={badge?.fitContent ? 0 : -rowGap / 2}
        alignSelf="stretch"
        alignItems="center"
      >
        {badge ? (
          <View
            padding={border.emphasis}
            borderRadius="$pill"
            backgroundColor="$background"
            maxWidth={badge.fitContent ? undefined : "100%"}
          >
            <View
              paddingHorizontal={badge.fitContent ? "$sm" : "$xxs"}
              borderRadius="$pill"
              backgroundColor={toneColors[badge.tone].background}
            >
              <Text
                variant="caption"
                bold
                color={toneColors[badge.tone].color}
                numberOfLines={1}
              >
                {badge.label}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      {label ? (
        <Text
          variant="caption"
          color="$colorSubtle"
          numberOfLines={1}
          textAlign="center"
          width="$row"
          marginTop="$xxs"
        >
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

export interface NearbyRowProps {
  children: ReactNode;
  accessibilityLabel?: string | undefined;
}

/** Scrolls `NearbyAvatar`s sideways; it bleeds through the `$xl` page gutter to the screen edges. */
export function NearbyRow({ children, accessibilityLabel }: NearbyRowProps) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      role="group"
      aria-label={accessibilityLabel}
      flexGrow={0}
      marginHorizontal={-space.xl}
      contentContainerStyle={{
        gap: rowGap,
        paddingHorizontal: space.xl,
        paddingVertical: space.xs,
      }}
    >
      {children}
    </ScrollView>
  );
}

export interface NearbyBannerProps {
  /** E.g. "Nearby" or "Nearby · Wants more bitcoin". */
  label: string;
  onPress?: (() => void) | undefined;
}

const bannerFrame = {
  gap: "$sm",
  paddingHorizontal: "$xl",
  paddingVertical: "$sm",
  backgroundColor: "$surfaceRaised",
} as const;

/** A flat strip under a conversation's top bar while the peer is nearby; place it edge to edge. */
export function NearbyBanner({ label, onPress }: NearbyBannerProps) {
  const content = (
    <>
      <Icon name="Radio" size="sm" color="$accent" />
      <Text variant="label" color="$color" flex={1} numberOfLines={1}>
        {label}
      </Text>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      pressStyle={{ opacity: opacity.dimmed }}
      focusVisibleStyle={focusRingInset}
      {...bannerFrame}
    >
      {content}
      <Icon name="ChevronRight" size="sm" color="$colorMuted" />
    </Pressable>
  ) : (
    <Row role="status" {...bannerFrame}>
      {content}
    </Row>
  );
}

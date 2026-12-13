import type { ReactNode } from "react";
import { View } from "tamagui";
import { Pressable } from "./controls";
import { Avatar } from "./display";
import { Icon } from "./icons";
import { Row, ScrollView, Text } from "./layout";
import { nearbyRowGap, toneColors } from "./styles";
import { border, opacity, space, typography } from "./tokens";

export type NearbyBadgeTone = "accent" | "info" | "neutral";
export interface NearbyBadge {
  label: string;
  tone: NearbyBadgeTone;
}

const badgeHeight = typography.lineHeight.caption + 2 * border.emphasis;

export type NearbyAvatarProps = {
  name: string;
  imageUrl?: string | undefined;
  label?: string | undefined;
  isSelf?: boolean | undefined;
  onPress: () => void;
  badge?: NearbyBadge | undefined;
  accessibilityLabel?: string | undefined;
};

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
      width="$row"
      flexShrink={0}
      pressStyle={{ opacity: opacity.dimmed }}
    >
      <View
        padding="$xxs"
        borderRadius="$pill"
        borderWidth={border.emphasis}
        borderColor={isSelf ? "$neutral" : "$accent"}
      >
        <Avatar name={name} uri={imageUrl} />
      </View>
      <View
        height={badgeHeight}
        marginTop={-space.sm}
        marginHorizontal={-nearbyRowGap / 2}
        alignSelf="stretch"
        alignItems="center"
      >
        {badge ? (
          <View
            padding={border.emphasis}
            borderRadius="$pill"
            backgroundColor="$background"
            maxWidth="100%"
          >
            <View
              paddingHorizontal="$xxs"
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
          alignSelf="stretch"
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
        gap: nearbyRowGap,
        paddingHorizontal: space.xl,
        paddingVertical: space.xs,
      }}
    >
      {children}
    </ScrollView>
  );
}

export interface NearbyBannerProps {
  label: string;
  onPress?: (() => void) | undefined;
}
export function NearbyBanner({ label, onPress }: NearbyBannerProps) {
  const Frame = onPress ? Pressable : Row;
  return (
    <Frame
      {...(onPress
        ? { onPress, pressStyle: { opacity: opacity.dimmed } }
        : { role: "status" })}
      gap="$sm"
      paddingHorizontal="$xl"
      paddingVertical="$sm"
      backgroundColor="$surfaceRaised"
    >
      <Icon name="Radio" size="sm" color="$accent" />
      <Text variant="label" color="$color" flex={1} numberOfLines={1}>
        {label}
      </Text>
      {onPress ? (
        <Icon name="ChevronRight" size="sm" color="$colorMuted" />
      ) : null}
    </Frame>
  );
}

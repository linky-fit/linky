import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  useWindowDimensions,
} from "react-native";
import { Portal, ScrollView, View } from "tamagui";
import { Button } from "./controls";
import type { LabeledAction } from "./controls";
import { Card, Row, Stack, Text } from "./layout";
import { border, shadow } from "./tokens";
import { tourCardPlacement } from "./tour-registry";

export interface TourTarget {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface GuidedTourProps {
  title: string;
  description: string;
  step: number;
  total: number;
  /** The highlighted element in window coordinates; the card sits on the opposite half. */
  target: TourTarget | null;
  back: LabeledAction;
  next: LabeledAction;
  skip: LabeledAction;
  /** Fits the card into the room away from the target, scrolling its explanation, which becomes one focusable live element. */
  adaptive?: boolean | undefined;
}

/** The on-screen keyboard's height while it is up, 0 otherwise and on the web. */
function useKeyboardHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener("keyboardDidShow", (event) =>
        setHeight(event.endCoordinates.height),
      ),
      Keyboard.addListener("keyboardDidHide", () => setHeight(0)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return height;
}

/** Four bands that dim everything around the target and leave it lit. */
const scrimBands = ({ top, left, width, height }: TourTarget) => [
  { top: 0, left: 0, right: 0, height: Math.max(0, top) },
  { top: top + height, left: 0, right: 0, bottom: 0 },
  { top, left: 0, width: Math.max(0, left), height },
  { top, left: left + width, right: 0, height },
];

export function GuidedTour({
  title,
  description,
  step,
  total,
  target,
  back,
  next,
  skip,
  adaptive = false,
}: GuidedTourProps) {
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const placement = tourCardPlacement(
    target,
    height,
    adaptive ? keyboardHeight : 0,
  );
  useEffect(() => {
    // Android reads the live region; VoiceOver needs the announcement.
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(`${title}. ${description}`);
  }, [title, description]);
  const explanation = (
    <>
      <Row justifyContent="space-between">
        <Text variant="title" flex={1}>
          {title}
        </Text>
        <Text variant="caption" color="$colorMuted">
          {step} / {total}
        </Text>
      </Row>
      <Text color="$colorSubtle">{description}</Text>
    </>
  );
  return (
    <Portal zIndex="$overlay">
      <Stack
        position="absolute"
        inset={0}
        pointerEvents="box-none"
        aria-live={adaptive ? undefined : "polite"}
      >
        {target ? (
          <>
            {scrimBands(target).map((band, index) => (
              <View
                key={index}
                position="absolute"
                {...band}
                backgroundColor="$scrim"
                pointerEvents="none"
                aria-hidden
              />
            ))}
            <View
              position="absolute"
              {...target}
              borderWidth={border.emphasis}
              borderColor="$accent"
              borderRadius="$card"
              pointerEvents="none"
              aria-hidden
            />
          </>
        ) : null}
        <Stack
          position="absolute"
          left="$xl"
          right="$xl"
          {...placement.edge}
          alignItems="center"
          pointerEvents="box-none"
        >
          <Card
            role="dialog"
            aria-label={title}
            width="100%"
            maxWidth="$sheetWidth"
            maxHeight={adaptive ? placement.maxHeight : undefined}
            boxShadow={shadow.floating}
          >
            {adaptive ? (
              <ScrollView flexGrow={0} flexShrink={1}>
                <Stack accessible tabIndex={0} aria-live="polite">
                  {explanation}
                </Stack>
              </ScrollView>
            ) : (
              explanation
            )}
            <Row flexWrap="wrap" justifyContent="flex-end" gap="$sm">
              <Button variant="ghost" onPress={skip.onPress}>
                {skip.label}
              </Button>
              <Button
                variant="secondary"
                disabled={step <= 1}
                onPress={back.onPress}
              >
                {back.label}
              </Button>
              <Button onPress={next.onPress}>{next.label}</Button>
            </Row>
          </Card>
        </Stack>
      </Stack>
    </Portal>
  );
}

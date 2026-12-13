import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  useWindowDimensions,
} from "react-native";
import { Portal, ScrollView, View } from "tamagui";
import { Button, type LabeledAction } from "./controls";
import { Card, Row, Stack, Text } from "./layout";
import { border, shadow } from "./tokens";
import {
  makeTourTargetRegistry,
  tourCardPlacement,
  TourRegistryContext,
  TourScopeContext,
  type TourTarget,
} from "./tour-hooks";

export type { TourTarget };

export function TourTargets({ children }: { readonly children: ReactNode }) {
  const [registry] = useState(makeTourTargetRegistry);
  return <TourRegistryContext value={registry}>{children}</TourRegistryContext>;
}

export function TourTargetScope({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  return <TourScopeContext value={active}>{children}</TourScopeContext>;
}

export interface GuidedTourProps {
  title: string;
  description: string;
  step: number;
  total: number;
  target: TourTarget | null;
  back: LabeledAction;
  next: LabeledAction;
  skip: LabeledAction;
  adaptive?: boolean | undefined;
}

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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const subs = [
      Keyboard.addListener("keyboardDidShow", (e) =>
        setKeyboardHeight(e.endCoordinates.height),
      ),
      Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0)),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);
  useEffect(() => {
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(`${title}. ${description}`);
  }, [title, description]);
  const placement = tourCardPlacement(
    target,
    height,
    adaptive ? keyboardHeight : 0,
  );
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
            {scrimBands(target).map((band, i) => (
              <View
                key={i}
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

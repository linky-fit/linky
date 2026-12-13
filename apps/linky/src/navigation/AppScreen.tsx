import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  IconButton,
  Screen,
  ScrollView,
  Stack,
  TopBar,
  TourTargetScope,
  useMedia,
} from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EvoluWaitBanner } from "../shell/EvoluWaitBanner";
import { KeyboardAvoiding } from "./keyboard";
import { useBackFallback } from "./keyboardMotion";
import { goBack } from "./navigate";
import { isTab, titleOf, type Route } from "./routes";

export interface AppScreenProps {
  readonly route: Route;
  readonly title?: string | undefined;
  readonly content?: ReactNode;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: (() => void) | undefined;
  readonly fill?: boolean;
  readonly ownsKeyboard?: boolean;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

export function AppScreen({
  route,
  title,
  content,
  leading,
  trailing,
  fill = false,
  ownsKeyboard = false,
  footer,
  onBack,
  children,
}: AppScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { wide } = useMedia();
  const tab = isTab(route.kind);
  useBackFallback(route, onBack);
  const focused = useIsFocused();
  const frame = (
    <Stack
      flex={1}
      gap="$none"
      width="100%"
      maxWidth="$readable"
      alignSelf="center"
    >
      <TopBar
        title={title ?? t(titleOf(route.kind))}
        content={content}
        large={tab}
        leading={
          tab ? (
            leading
          ) : (
            <IconButton
              icon="ChevronLeft"
              size="sm"
              variant="ghost"
              accessibilityLabel={t("back")}
              testID="topbar-back"
              onPress={onBack ?? (() => goBack(route))}
            />
          )
        }
        trailing={trailing}
      />
      <EvoluWaitBanner inset={wide} />
      <Stack flex={1} gap="$none" testID="page-frame">
        {fill ? (
          children
        ) : (
          <ScrollView flex={1} keyboardShouldPersistTaps="handled">
            <Screen>{children}</Screen>
          </ScrollView>
        )}
      </Stack>
      {footer ? (
        <Stack
          gap="$sm"
          paddingHorizontal="$xl"
          paddingTop="$xs"
          paddingBottom="$lg"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {footer}
        </Stack>
      ) : null}
    </Stack>
  );
  return (
    <TourTargetScope active={focused}>
      <Stack
        flex={1}
        gap="$none"
        backgroundColor="$background"
        testID="app-screen"
        paddingTop={insets.top}
        paddingBottom={tab && !wide ? 0 : insets.bottom}
      >
        {ownsKeyboard ? frame : <KeyboardAvoiding>{frame}</KeyboardAvoiding>}
      </Stack>
    </TourTargetScope>
  );
}

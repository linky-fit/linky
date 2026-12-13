import { useTranslation } from "@linky-fit/linky-core/react/misc";
import * as UI from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EvoluWaitBanner } from "../shell/ShellChrome";
import { KeyboardAvoiding } from "./keyboard";
import { useBackFallback } from "./keyboardMotion";
import { goBack, isTab, type Route, titleOf } from "./navigate";
export function AppScreen(p: {
  readonly route: Route;
  readonly title?: string | undefined;
  readonly content?: ReactNode;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: (() => void) | undefined;
  readonly fill?: boolean;
  readonly ownsKeyboard?: boolean;
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { wide } = UI.useMedia();
  const tab = isTab(p.route.kind);
  useBackFallback(p.route, p.onBack);
  const focused = useIsFocused();
  const leading = tab ? (
    p.leading
  ) : (
    <UI.IconButton
      icon="ChevronLeft"
      size="sm"
      variant="ghost"
      accessibilityLabel={t("back")}
      testID="topbar-back"
      onPress={p.onBack ?? (() => goBack(p.route))}
    />
  );
  const frame = (
    <UI.Stack
      flex={1}
      gap="$none"
      width="100%"
      maxWidth="$readable"
      alignSelf="center"
    >
      <UI.TopBar
        title={p.title ?? t(titleOf(p.route.kind))}
        content={p.content}
        large={tab}
        leading={leading}
        trailing={p.trailing}
      />
      <EvoluWaitBanner inset={wide} />
      <UI.Stack flex={1} gap="$none" testID="page-frame">
        {p.fill ? (
          p.children
        ) : (
          <UI.ScrollView flex={1} keyboardShouldPersistTaps="handled">
            <UI.Screen>{p.children}</UI.Screen>
          </UI.ScrollView>
        )}
      </UI.Stack>
      {p.footer && (
        <UI.Stack
          gap="$sm"
          paddingHorizontal="$xl"
          paddingTop="$xs"
          paddingBottom="$lg"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {p.footer}
        </UI.Stack>
      )}
    </UI.Stack>
  );
  return (
    <UI.TourTargetScope active={focused}>
      <UI.Stack
        flex={1}
        gap="$none"
        backgroundColor="$background"
        testID="app-screen"
        paddingTop={insets.top}
        paddingBottom={tab && !wide ? 0 : insets.bottom}
      >
        {p.ownsKeyboard ? frame : <KeyboardAvoiding>{frame}</KeyboardAvoiding>}
      </UI.Stack>
    </UI.TourTargetScope>
  );
}

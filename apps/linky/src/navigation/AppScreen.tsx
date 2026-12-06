import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  IconButton,
  ScrollView,
  Screen,
  Stack,
  TopBar,
  TourTargetScope,
  useMedia,
} from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, KeyboardAvoidingView, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EvoluWaitBanner } from "../shell/EvoluWaitBanner";
import { useBackFallback } from "./backFallback";
import { goBack } from "./navigate";
import { isTab, titleOf, type Route } from "./routes";

export interface AppScreenProps {
  readonly route: Route;
  /** Replaces the route's own title, e.g. with a contact's name. */
  readonly title?: string | undefined;
  /** Replaces the title with richer content, e.g. a contact button. */
  readonly content?: ReactNode;
  /** A tab root's action where a pushed screen has its back button, e.g. the contacts search. */
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  /** Takes back over from the stack, e.g. a form's second step returning to its first. */
  readonly onBack?: (() => void) | undefined;
  /** The screen lays out and scrolls its own content, like a conversation. */
  readonly fill?: boolean;
  /** Actions pinned below the body, e.g. a form's save, kept above the on-screen keyboard. */
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

/** Whether the on-screen keyboard is up; it covers the bottom safe area while it is. */
const useKeyboardShown = (): boolean => {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hide = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const subscriptions = [
      Keyboard.addListener(show, () => setShown(true)),
      Keyboard.addListener(hide, () => setShown(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return shown;
};

/** A screen's frame: its top bar with back, the safe-area edges, a scrolling body and its footer, all clear of the on-screen keyboard. */
export function AppScreen({
  route,
  title,
  content,
  leading,
  trailing,
  fill = false,
  footer,
  onBack,
  children,
}: AppScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { wide } = useMedia();
  const tab = isTab(route.kind);
  const keyboardShown = useKeyboardShown();
  useBackFallback(route, onBack);
  const focused = useIsFocused();
  return (
    <TourTargetScope active={focused}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <Stack
          flex={1}
          gap="$none"
          backgroundColor="$background"
          testID="app-screen"
          paddingTop={insets.top}
          // The tab bar keeps the bottom edge of a tab root on phones.
          paddingBottom={(tab && !wide) || keyboardShown ? 0 : insets.bottom}
        >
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
        </Stack>
      </KeyboardAvoidingView>
    </TourTargetScope>
  );
}

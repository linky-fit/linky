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
import type { ReactNode } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EvoluWaitBanner } from "../shell/EvoluWaitBanner";
import { useBackFallback } from "./backFallback";
import { KeyboardAvoiding } from "./keyboard";
import { useGoBack } from "./navigate";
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
  /** Where back leads in place of the route's own parent, e.g. the conversation holding a shared copy. */
  readonly up?: Route | undefined;
  /** The screen lays out and scrolls its own content, like a conversation. */
  readonly fill?: boolean;
  /** The screen keeps itself clear of the on-screen keyboard, like a conversation whose composer rides on it. */
  readonly ownsKeyboard?: boolean;
  /** Actions pinned below the body, e.g. a form's save, kept above the on-screen keyboard. */
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

/** A screen's frame: its top bar with back, the safe-area edges, a scrolling body and its footer, all clear of the on-screen keyboard. */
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
  up,
  children,
}: AppScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { wide } = useMedia();
  const tab = isTab(route.kind);
  const goBack = useGoBack();
  const back = onBack ?? (up ? () => goBack(route, up) : undefined);
  useBackFallback(route, back);
  const focused = useIsFocused();
  const frame = (
    <Stack
      flex={1}
      gap="$none"
      width="100%"
      maxWidth={
        Platform.OS === "web" &&
        wide &&
        (route.kind === "chat" || route.kind === "groupConversation")
          ? "100%"
          : "$readable"
      }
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
              onPress={back ?? (() => goBack(route))}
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
        // The tab bar keeps the bottom edge of a tab root on phones.
        paddingBottom={tab && !wide ? 0 : insets.bottom}
      >
        {ownsKeyboard ? frame : <KeyboardAvoiding>{frame}</KeyboardAvoiding>}
      </Stack>
    </TourTargetScope>
  );
}

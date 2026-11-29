import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  IconButton,
  ScrollView,
  Screen,
  Stack,
  TopBar,
  useMedia,
} from "@linky-fit/ui";
import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBackFallback } from "./backFallback";
import { goBack } from "./navigate";
import { isTab, titleOf, type Destination } from "./routes";

export interface AppScreenProps {
  readonly destination: Destination;
  /** Replaces the destination's own title, e.g. with a contact's name. */
  readonly title?: string | undefined;
  /** Replaces the title with richer content, e.g. a contact button. */
  readonly content?: ReactNode;
  /** A tab root's action where a pushed screen has its back button, e.g. the contacts search. */
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  /** The screen lays out and scrolls its own content, like a conversation. */
  readonly fill?: boolean;
  readonly children: ReactNode;
}

/** A screen's frame: its top bar with back, the safe-area edges, and a scrolling body. */
export function AppScreen({
  destination,
  title,
  content,
  leading,
  trailing,
  fill = false,
  children,
}: AppScreenProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { wide } = useMedia();
  const tab = isTab(destination.kind);
  useBackFallback(destination);
  return (
    <Stack
      flex={1}
      gap="$none"
      backgroundColor="$background"
      paddingTop={insets.top}
      // The tab bar keeps the bottom edge of a tab root on phones.
      paddingBottom={tab && !wide ? 0 : insets.bottom}
    >
      <TopBar
        title={title ?? t(titleOf(destination.kind))}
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
              onPress={() => goBack(destination)}
            />
          )
        }
        trailing={trailing}
      />
      {fill ? (
        children
      ) : (
        <ScrollView flex={1} keyboardShouldPersistTaps="handled">
          <Screen>{children}</Screen>
        </ScrollView>
      )}
    </Stack>
  );
}

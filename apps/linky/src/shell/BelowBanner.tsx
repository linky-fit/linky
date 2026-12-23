import { Stack } from "@linky-fit/ui";
import { useState, type ReactNode } from "react";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

/** Puts content below a banner that pads itself clear of the status bar: while the banner shows, the content has no top inset left to pad. */
export function BelowBanner({
  banner,
  children,
}: {
  readonly banner: ReactNode;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState(false);
  return (
    <>
      <Stack
        flexShrink={0}
        onLayout={({ nativeEvent }) => setShown(nativeEvent.layout.height > 0)}
      >
        {banner}
      </Stack>
      <SafeAreaInsetsContext.Provider
        value={shown ? { ...insets, top: 0 } : insets}
      >
        {children}
      </SafeAreaInsetsContext.Provider>
    </>
  );
}

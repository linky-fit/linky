import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { View } from "tamagui";
import { Stack } from "./layout";

/** Keeps a full-screen overlay's content clear of the status bar and the home indicator. */
export function SafeAreaEdges({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Stack
      flex={1}
      minHeight={0}
      paddingTop={insets.top}
      paddingBottom={insets.bottom}
    >
      {children}
    </Stack>
  );
}

/** Keeps a floating overlay pinned to the top of the screen clear of the status bar. */
export function SafeAreaTop({ children }: { children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <View width="100%" paddingTop={top} pointerEvents="box-none">
      {children}
    </View>
  );
}

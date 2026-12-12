import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { View } from "tamagui";
import { Stack } from "./layout";

export function SafeAreaEdges({ children }: { children: ReactNode }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <Stack flex={1} minHeight={0} paddingTop={top} paddingBottom={bottom}>
      {children}
    </Stack>
  );
}

export function SafeAreaTop({ children }: { children: ReactNode }) {
  return (
    <View
      width="100%"
      paddingTop={useSafeAreaInsets().top}
      pointerEvents="box-none"
    >
      {children}
    </View>
  );
}

import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

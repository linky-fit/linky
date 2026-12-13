import type { ReactNode } from "react";
import { View } from "tamagui";
import { Stack } from "./layout";

export const SafeAreaEdges = ({ children }: { children: ReactNode }) => (
  <Stack flex={1} minHeight={0} data-safe-area="top">
    <Stack flex={1} minHeight={0} data-safe-area="bottom">
      {children}
    </Stack>
  </Stack>
);

export const SafeAreaTop = ({ children }: { children: ReactNode }) => (
  <View width="100%" pointerEvents="box-none" data-safe-area="top">
    {children}
  </View>
);

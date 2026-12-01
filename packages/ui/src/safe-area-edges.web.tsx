import type { ReactNode } from "react";
import { Stack } from "./layout";

/** Marks the screen edges that the web app pads by the device insets (see README). */
export function SafeAreaEdges({ children }: { children: ReactNode }) {
  return (
    <Stack flex={1} minHeight={0} data-safe-area="top">
      <Stack flex={1} minHeight={0} data-safe-area="bottom">
        {children}
      </Stack>
    </Stack>
  );
}

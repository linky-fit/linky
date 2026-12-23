import type { ReactNode } from "react";
import { RetriedScreen } from "./RetriedScreen";
import { RetriedScreenContext } from "./screenDownload";

/** Hands the web entry's route files the screen they show for one that failed to download. */
export function ScreenRetryProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <RetriedScreenContext value={RetriedScreen}>
      {children}
    </RetriedScreenContext>
  );
}

import type { ReactNode } from "react";

/** Phones carry every screen in one bundle, so none can fail to download. */
export function ScreenRetryProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  return children;
}

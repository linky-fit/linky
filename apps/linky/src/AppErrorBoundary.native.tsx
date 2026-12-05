import type { ReactNode } from "react";

/** Phones keep expo-router's handling of a failed render; the diagnostics download is the web's. */
export function AppErrorBoundary({
  children,
}: {
  readonly children: ReactNode;
}) {
  return children;
}

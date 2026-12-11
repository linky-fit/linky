import type { ReactNode } from "react";
import { TamaguiProvider } from "tamagui";
import { config } from "./config";
import { BaseThemeContext } from "./theme-name";
import type { ColorMode } from "./tokens";

export type UIProviderProps = { children: ReactNode } & (
  | { mode: ColorMode; brand?: "linky" | undefined }
  | { mode: "dark"; brand: "fazole" }
);

export function UIProvider({ mode, brand, children }: UIProviderProps) {
  const theme = brand === "fazole" ? "dark_fazole" : mode;
  return (
    <TamaguiProvider config={config} defaultTheme={theme}>
      <BaseThemeContext value={theme}>{children}</BaseThemeContext>
    </TamaguiProvider>
  );
}

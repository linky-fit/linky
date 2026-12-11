import { createContext } from "react";

/** The base theme `UIProvider` applies; outgoing messages wear its `_outgoing` sub-theme. */
export type BaseThemeName = "light" | "dark" | "dark_fazole";

/** Lets lean views read the base theme without a Tamagui hook. */
export const BaseThemeContext = createContext<BaseThemeName>("dark");

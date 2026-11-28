import { getLocales } from "expo-localization";

/** The OS's first preferred language tag; empty when it states none. */
export const deviceLanguage = (): string =>
  (getLocales()[0]?.languageTag ?? "").trim();

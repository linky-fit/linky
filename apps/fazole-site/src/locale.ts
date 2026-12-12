import { createContext, useContext, useEffect, useState } from "react";
import { dict } from "./copy";
import type { CopyKey, Translate } from "./copy";

export type SiteLocale = "cs" | "en";
const KEY = "linky.fazole.language";

export interface LocaleState {
  readonly locale: SiteLocale;
  readonly setLocale: (locale: SiteLocale) => void;
}
export const LocaleContext = createContext<LocaleState | undefined>(undefined);

export const useSiteLocale = () => {
  const [locale, setLocale] = useState<SiteLocale>(() => {
    const s = typeof window !== "undefined" ? localStorage.getItem(KEY) : null;
    if (s === "cs" || s === "en") return s;
    return typeof navigator !== "undefined" &&
      navigator.language.toLowerCase().startsWith("cs")
      ? "cs"
      : "en";
  });
  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem(KEY, locale);
  }, [locale]);
  return [locale, setLocale] as const;
};

export const useLocale = () => {
  const s = useContext(LocaleContext);
  if (!s) throw new Error("useLocale needs a LocaleProvider");
  return s;
};

export const useT = (): Translate => {
  const i = useLocale().locale === "cs" ? 0 : 1;
  return (key: CopyKey, arg?: string) =>
    (dict[key].split("|")[i] ?? "").replace("{0}", arg ?? "");
};

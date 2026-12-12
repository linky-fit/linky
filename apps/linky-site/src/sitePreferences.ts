import type { ColorMode } from "@linky-fit/ui/tokens";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

export type SiteLocale = "cs" | "de" | "en" | "sk";
export type SiteDisplayCurrency = "sat" | "btc" | "czk" | "eur" | "chf" | "usd";
export type ColorModePreference = ColorMode | "auto";

export const linkyWebAppUrl = "https://app.linky.fit";
export const siteDisplayCurrencies: readonly SiteDisplayCurrency[] = [
  "sat",
  "btc",
  "czk",
  "eur",
  "chf",
  "usd",
];
export const colorModePreferences: readonly ColorModePreference[] = [
  "auto",
  "light",
  "dark",
];
export const siteLocaleStorageKey = "linky.lang";
export const siteDisplayCurrencyStorageKey = "linky.display_currency.v1";
const locales: readonly SiteLocale[] = ["cs", "de", "en", "sk"];

const browserLang = () =>
  typeof navigator === "undefined"
    ? ""
    : ((navigator.languages?.find((l) => l.trim()) ?? navigator.language) || "")
        .trim()
        .toLowerCase();

export const getInitialSiteLocale = (): SiteLocale => {
  const s =
    typeof window === "undefined"
      ? null
      : localStorage.getItem(siteLocaleStorageKey);
  return (
    locales.find((l) => l === s) ??
    locales.find((l) => browserLang().startsWith(l)) ??
    "en"
  );
};

export const getInitialSiteDisplayCurrency = (): SiteDisplayCurrency => {
  const l = browserLang();
  const fb: SiteDisplayCurrency = l.startsWith("cs")
    ? "czk"
    : l.startsWith("de") || l.startsWith("sk")
      ? "eur"
      : l.startsWith("en")
        ? "usd"
        : "sat";
  const raw = (
    typeof window === "undefined"
      ? fb
      : (localStorage.getItem(siteDisplayCurrencyStorageKey) ?? fb)
  )
    .trim()
    .toLowerCase();
  return raw === "b"
    ? "btc"
    : (siteDisplayCurrencies.find((c) => c === raw) ?? "sat");
};

export const useSiteLocale = () => {
  const [locale, setLocale] = useState(getInitialSiteLocale);
  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem(siteLocaleStorageKey, locale);
  }, [locale]);
  return [locale, setLocale] as const;
};

export const useReveal = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return { ref, visible };
};

export const useCopied = () => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return [
    copied,
    (v: string) => void copyTextToClipboard(v).then(setCopied),
  ] as const;
};

const colorKey = "linky.color_mode";
const storedMode = localStorage.getItem(colorKey);
let colorPref: ColorModePreference =
  storedMode === "light" || storedMode === "dark" ? storedMode : "auto";
const listeners = new Set<() => void>();
const mq = () => matchMedia("(prefers-color-scheme: light)");
const sub = (fn: () => void) => {
  const q = mq();
  listeners.add(fn);
  q.addEventListener("change", fn);
  return () => {
    listeners.delete(fn);
    q.removeEventListener("change", fn);
  };
};
export const setColorModePreference = (next: ColorModePreference) => {
  colorPref = next;
  if (next === "auto") localStorage.removeItem(colorKey);
  else localStorage.setItem(colorKey, next);
  listeners.forEach((fn) => fn());
};
export const useColorMode = (): ColorMode =>
  useSyncExternalStore(sub, () =>
    colorPref === "auto" ? (mq().matches ? "light" : "dark") : colorPref,
  );
export const useColorModePreference = (): ColorModePreference =>
  useSyncExternalStore(sub, () => colorPref);

export const copyTextToClipboard = async (value: string): Promise<boolean> => {
  const text = value.trim();
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback */
  }
  if (typeof document === "undefined") return false;
  const el = Object.assign(document.createElement("textarea"), {
    value: text,
    readOnly: true,
    style: "position:absolute;opacity:0;pointer-events:none;left:-9999px",
  });
  document.body.append(el);
  el.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    el.remove();
  }
};

import type { DisplayCurrency } from "./displayAmounts";

import type { Lang } from "./lang";

/** `language`: the device's first preferred language tag, lowercased. */
export const getDefaultLang = (language: string): Lang => {
  if (language.startsWith("cs")) return "cs";
  if (language.startsWith("de")) return "de";
  if (language.startsWith("pt")) return "pt";
  if (language.startsWith("sk")) return "sk";
  return "en";
};

export const getDefaultDisplayCurrency = (
  language: string,
): DisplayCurrency => {
  if (language.startsWith("cs")) return "czk";
  if (language.startsWith("sk")) return "eur";
  if (language.startsWith("en")) return "usd";
  if (language.startsWith("pt-br")) return "brl";
  return "sat";
};

export const getDefaultAllowedDisplayCurrencies = (
  language: string,
): DisplayCurrency[] => {
  const defaultCurrency = getDefaultDisplayCurrency(language);
  return defaultCurrency === "sat" ? ["sat"] : [defaultCurrency, "sat"];
};

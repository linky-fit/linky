import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { getDefaultLang } from "./browserPreferences";

export const LANGS = ["cs", "de", "en", "pt", "sk"] as const;
export type Lang = (typeof LANGS)[number];

export const isLang = (value: string | null | undefined): value is Lang =>
  LANGS.some((lang) => lang === value);

const LANG_STORAGE_KEY = "linky.lang";

/** `preferredLanguage`: the device's first preferred language tag, lowercased. */
export const readStoredLang = (
  kv: KeyValueStorage,
  preferredLanguage: string,
): Lang => {
  const stored = kv.getItem(LANG_STORAGE_KEY);
  return isLang(stored) ? stored : getDefaultLang(preferredLanguage);
};

export const storeLang = (kv: KeyValueStorage, lang: Lang): void =>
  kv.setItem(LANG_STORAGE_KEY, lang);

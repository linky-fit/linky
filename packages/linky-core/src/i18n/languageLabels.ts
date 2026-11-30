import type { I18nKey, Lang } from "./index";

export const LANGUAGE_LABEL_KEYS = {
  cs: "czech",
  de: "german",
  en: "english",
  pt: "portuguese",
  sk: "slovak",
} as const satisfies Record<Lang, I18nKey>;

export const LANGUAGES: ReadonlyArray<{
  key: (typeof LANGUAGE_LABEL_KEYS)[Lang];
  value: Lang;
}> = [
  { key: "czech", value: "cs" },
  { key: "german", value: "de" },
  { key: "english", value: "en" },
  { key: "portuguese", value: "pt" },
  { key: "slovak", value: "sk" },
];

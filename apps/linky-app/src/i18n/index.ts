import { isLang, readStoredLang, type Lang } from "../utils/lang";
import { localStorageKv } from "../utils/storage";
import { cs } from "@linky-fit/linky-core/i18n/cs";
import { de } from "@linky-fit/linky-core/i18n/de";
import { en } from "@linky-fit/linky-core/i18n/en";
import { pt } from "@linky-fit/linky-core/i18n/pt";
import { sk } from "@linky-fit/linky-core/i18n/sk";

export const translations = { cs, de, en, pt, sk } as const satisfies Record<
  Lang,
  unknown
>;
export type { Lang };
export type I18nKey = keyof typeof translations.cs;
export type Translate = (key: I18nKey) => string;

export { isLang };

export const getInitialLang = (): Lang => readStoredLang(localStorageKv);

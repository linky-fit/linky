import { isLang, type Lang } from "../utils/lang";
import { cs } from "./cs";
import { de } from "./de";
import { en } from "./en";
import { pt } from "./pt";
import { sk } from "./sk";

export const translations = { cs, de, en, pt, sk } as const satisfies Record<
  Lang,
  unknown
>;
export type { Lang };
export type I18nKey = keyof typeof translations.cs;
export type Translate = (key: I18nKey) => string;

export { isLang };

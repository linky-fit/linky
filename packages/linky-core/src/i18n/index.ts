import { isLang, type Lang } from "../utils/lang";
import { cs } from "./cs";
import { de } from "./de";
import type { I18nKey } from "./decodeLocale";
import { en } from "./en";
import { pt } from "./pt";
import { sk } from "./sk";

export const translations = { cs, de, en, pt, sk } as const satisfies Record<
  Lang,
  Record<I18nKey, string>
>;
export type { I18nKey, Lang };
export type Translate = (key: I18nKey) => string;

export { isLang };

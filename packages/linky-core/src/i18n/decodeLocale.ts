import { en } from "./en";

export type I18nKey = keyof typeof en;

const isI18nKey = (key: string): key is I18nKey =>
  Object.prototype.hasOwnProperty.call(en, key);

const EN_KEYS: ReadonlyArray<I18nKey> = Object.keys(en).filter(isI18nKey);

export const decodeLocale = (packed: string): Record<I18nKey, string> => {
  const values = packed.split("\n");
  if (values.length !== EN_KEYS.length) {
    throw new Error(
      `Locale entry count mismatch: expected ${EN_KEYS.length}, got ${values.length}`,
    );
  }
  const out: Record<I18nKey, string> = { ...en };
  EN_KEYS.forEach((key, index) => {
    out[key] = values[index] ?? en[key];
  });
  return out;
};

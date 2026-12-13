import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import {
  translations,
  type I18nKey,
  type Lang,
  type Translate,
} from "../i18n/index";
import { displayPrefsAtom } from "../state/shell/displayPrefs";

export const useTranslation = (): { lang: Lang; t: Translate } => {
  const lang = useAtomValue(displayPrefsAtom, (p) => p.lang);
  const t = useCallback((key: I18nKey) => translations[lang][key], [lang]);
  return { lang, t };
};

export const useSetLang = (): ((lang: Lang) => void) => {
  const setPrefs = useAtomSet(displayPrefsAtom);
  return useCallback(
    (lang: Lang) => setPrefs((p) => ({ ...p, lang })),
    [setPrefs],
  );
};

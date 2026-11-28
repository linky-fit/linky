import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import {
  translations,
  type I18nKey,
  type Lang,
  type Translate,
} from "../i18n/index";
import { displayPrefsAtom } from "../state/shell/displayPrefs";

/** The UI language and its copy. */
export const useTranslation = (): { lang: Lang; t: Translate } => {
  const lang = useAtomValue(displayPrefsAtom, (prefs) => prefs.lang);
  const t = useCallback((key: I18nKey) => translations[lang][key], [lang]);
  return { lang, t };
};

/** Sets the UI language, which this device keeps. */
export const useSetLang = (): ((lang: Lang) => void) => {
  const setPrefs = useAtomSet(displayPrefsAtom);
  return useCallback(
    (lang: Lang) => setPrefs((prefs) => ({ ...prefs, lang })),
    [setPrefs],
  );
};

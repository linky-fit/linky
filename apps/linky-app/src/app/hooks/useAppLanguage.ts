import React from "react";
import { useSetLang } from "@linky-fit/linky-core/react/useTranslation";
import { useTranslation } from "./shell";

/** The UI language with its setter; the language is set on the document. */
export const useAppLanguage = () => {
  const { lang, t } = useTranslation();
  const setLang = useSetLang();

  React.useEffect(() => {
    try {
      document.documentElement.lang = lang;
      document.documentElement.setAttribute("translate", "no");
      document.documentElement.classList.add("notranslate");
    } catch {
      // ignore
    }
  }, [lang]);

  return { lang, setLang, t };
};

import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useEffect } from "react";
import { showAppLanguage } from "../platform/appLanguage";

/** Keeps the page and formatting on the UI language as the user changes it. */
export function AppLanguage() {
  const { lang } = useTranslation();
  useEffect(() => showAppLanguage(lang), [lang]);
  return null;
}

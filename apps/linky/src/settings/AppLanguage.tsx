import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useEffect } from "react";
import { showAppLanguage } from "../platform/appLanguage";

export function AppLanguage() {
  const { lang } = useTranslation();
  useEffect(() => showAppLanguage(lang), [lang]);
  return null;
}

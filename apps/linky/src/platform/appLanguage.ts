export { getPageOrBrowserLanguage as formattingLanguage } from "./browserLanguage.web";

/** Puts the UI language on the page, where formatting and browser translators read it. */
export const showAppLanguage = (lang: string): void => {
  const root = document.documentElement;
  root.lang = lang;
  root.setAttribute("translate", "no");
  root.classList.add("notranslate");
};

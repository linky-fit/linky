/** The browser's first preferred language tag, lowercased; empty outside a browser. */
export const getPrimaryBrowserLanguage = (): string => {
  if (typeof navigator === "undefined") return "";

  const preferredLanguages = Array.isArray(navigator.languages)
    ? navigator.languages
    : [];

  for (const language of preferredLanguages) {
    const normalized = String(language ?? "")
      .trim()
      .toLowerCase();
    if (normalized) return normalized;
  }

  return navigator.language.trim().toLowerCase();
};

/** The page's language, else the browser's; what formatting falls back to without one. */
export const getPageOrBrowserLanguage = (): string => {
  if (typeof document !== "undefined") {
    const docLang = (document.documentElement?.lang ?? "").trim();
    if (docLang) return docLang;
  }
  if (typeof navigator !== "undefined") return navigator.language.trim();
  return "";
};

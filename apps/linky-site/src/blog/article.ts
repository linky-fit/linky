import type { SiteLocale } from "../sitePreferences";

export type Localized<T> = { en: T } & Partial<Record<SiteLocale, T>>;
export interface Author {
  name: string;
  avatar: string;
  bio: Localized<string>;
  nostr?: string;
  x?: string;
  linky?: string;
}
export interface ArticleTranslation {
  title: string;
  description: string;
  coverAlt: string;
  body: string;
}
export interface Article {
  publishedOn: string;
  author: Author;
  cover: string;
  translations: Partial<Record<SiteLocale, ArticleTranslation>>;
}

const blogCopyRaw: Record<SiteLocale, string> = {
  cs: "Blog|Příběhy a nápady lidí, kteří stojí za Linky.|Všechny články|Autor",
  en: "Blog|Stories and ideas from the people behind Linky.|All articles|Written by",
  de: "Blog|Geschichten und Ideen der Menschen hinter Linky.|Alle Artikel|Geschrieben von",
  sk: "Blog|Príbehy a nápady ľudí, ktorí stoja za Linky.|Všetky články|Autor",
};

export const blogCopy = (locale: SiteLocale) => {
  const [
    title = "",
    description = "",
    allArticlesLabel = "",
    writtenByLabel = "",
  ] = blogCopyRaw[locale].split("|");
  return { title, description, allArticlesLabel, writtenByLabel };
};

export const translateArticle = (article: Article, locale: SiteLocale) => {
  const order: SiteLocale[] =
    locale === "sk" ? ["sk", "cs", "en", "de"] : [locale, "en", "cs", "de"];
  for (const language of order) {
    const tr = article.translations[language];
    if (tr)
      return {
        ...tr,
        language,
        bio: article.author.bio[language] ?? article.author.bio.en,
        publishedOn: new Intl.DateTimeFormat(language, {
          dateStyle: "long",
          timeZone: "UTC",
        }).format(new Date(article.publishedOn)),
      };
  }
  throw new Error("An article needs at least one translation");
};

export const articleSlug = (path: string) =>
  /^\/blog\/([^/]+)\/?$/u.exec(path)?.[1];

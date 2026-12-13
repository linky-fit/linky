import * as UI from "@linky-fit/ui";
import { useEffect } from "react";
import { PageHeader, SiteLayout } from "../SiteLayout";
import { useSiteLocale } from "../sitePreferences";
import { blogCopy, translateArticle } from "./article";
import { articleHref, articles } from "./articles";

const [S, T] = [UI.Stack, UI.Text];

export default function BlogPage() {
  const [locale, setLocale] = useSiteLocale();
  const c = blogCopy(locale);
  useEffect(() => {
    document.title = `Linky ${c.title}`;
  }, [c.title]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content>
      <PageHeader title={c.title} subtitle={c.description} />
      {articles.map((article) => {
        const { title, description, coverAlt, publishedOn } = translateArticle(
          article,
          locale,
        );
        return (
          <UI.Card
            key={article.slug}
            render={<a href={articleHref(article.slug)} />}
            padding="$none"
            gap="$none"
            overflow="hidden"
            hoverStyle={{ opacity: UI.opacity.dimmed }}
          >
            <UI.Image
              src={article.cover}
              alt={coverAlt}
              width="100%"
              aspectRatio={16 / 9}
              objectFit="cover"
            />
            <S padding="$lg" gap="$sm">
              <T variant="caption" color="$colorMuted">
                {publishedOn} · {article.author.name}
              </T>
              <T variant="heading" color="$colorStrong">
                {title}
              </T>
              <T color="$colorMuted">{description}</T>
            </S>
          </UI.Card>
        );
      })}
    </SiteLayout>
  );
}

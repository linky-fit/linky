import * as UI from "@linky-fit/ui";
import { useEffect } from "react";
import { Heading, SiteLayout } from "../SiteLayout";
import { useSiteLocale } from "../sitePreferences";
import { blogCopy, translateArticle } from "./article";
import type { articles } from "./articles";
import { ArticleBody } from "./prose";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];

export default function ArticlePage({
  article,
}: {
  article: (typeof articles)[number];
}) {
  const [locale, setLocale] = useSiteLocale();
  const c = blogCopy(locale);
  const { title, description, coverAlt, publishedOn, bio, language, body } =
    translateArticle(article, locale);
  const { author } = article;
  useEffect(() => {
    document.title = `${title} · Linky ${c.title}`;
  }, [title, c.title]);

  const socials = [
    author.linky && [
      "Linky",
      "/icon.svg",
      `https://linky.fit/p/${author.linky}`,
    ],
    author.nostr && ["Nostr", "/nostr.svg", `https://njump.me/${author.nostr}`],
    author.x && ["X", "/x.svg", `https://x.com/${author.x}`],
  ].filter((x): x is [string, string, string] => Boolean(x));

  return (
    <SiteLayout
      locale={locale}
      onLocaleChange={setLocale}
      content="article"
      lang={language}
    >
      <UI.Button
        render={<a href="/blog/" />}
        role="link"
        variant="ghost"
        size="sm"
        icon="ArrowLeft"
        alignSelf="flex-start"
      >
        {c.allArticlesLabel}
      </UI.Button>
      <S gap="$sm">
        <T eyebrow>{publishedOn}</T>
        <Heading>{title}</Heading>
        <T variant="title" fontWeight="$regular" color="$colorSubtle">
          {description}
        </T>
      </S>
      <R gap="$sm">
        <UI.Avatar name={author.name} uri={author.avatar} size="sm" />
        <T variant="label">{author.name}</T>
      </R>
      <UI.Image
        src={article.cover}
        alt={coverAlt}
        width="100%"
        aspectRatio={16 / 9}
        objectFit="cover"
        borderRadius="$card"
      />
      <ArticleBody body={body} />
      <UI.Divider marginVertical="$xxl" />
      <S alignItems="center" gap="$md">
        <UI.Avatar name={author.name} uri={author.avatar} size="lg" />
        <S alignItems="center" gap="$xs">
          <T eyebrow>{c.writtenByLabel}</T>
          <T variant="heading" color="$colorStrong">
            {author.name}
          </T>
        </S>
        <T color="$colorMuted" textAlign="center" maxWidth="$sheetWidth">
          {bio}
        </T>
        <R gap="$md">
          {socials.map(([name, icon, href]) => (
            <S
              key={name}
              render={
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${author.name} · ${name}`}
                />
              }
              hoverStyle={{ opacity: UI.opacity.dimmed }}
            >
              <UI.Image
                src={icon}
                width="$iconXl"
                height="$iconXl"
                aria-hidden
              />
            </S>
          ))}
        </R>
      </S>
    </SiteLayout>
  );
}

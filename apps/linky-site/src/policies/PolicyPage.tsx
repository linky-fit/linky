import { Stack, Text } from "@linky-fit/ui";
import { useEffect } from "react";
import { SiteLayout } from "../SiteLayout";
import type { SiteLocale } from "../sitePreferences";
import { useSiteLocale } from "../useSiteLocale";

type Policy = Record<
  SiteLocale,
  {
    title: string;
    sections: { title: string; paragraphs: string[]; id?: string }[];
  }
>;

const contact = {
  cs: [
    "Kontakt",
    "V Linky otevři Nastavení → Zpětná vazba nebo napiš vývojáři uvedenému na Google Play.",
  ],
  de: [
    "Kontakt",
    "Öffne in Linky Einstellungen → Feedback oder schreib dem bei Google Play genannten Entwickler.",
  ],
  en: [
    "Contact",
    "Open Settings → Feedback in Linky or email the developer listed on Google Play.",
  ],
  sk: [
    "Kontakt",
    "V Linky otvor Nastavenia → Spätná väzba alebo napíš vývojárovi uvedenému na Google Play.",
  ],
} as const;

export function PolicyPage({ copy }: { copy: Policy }) {
  const [locale, setLocale] = useSiteLocale();
  const { title, sections } = copy[locale];
  const [contactTitle, instructions] = contact[locale];

  useEffect(() => {
    document.title = `Linky · ${title}`;
    if (location.hash === "#how-to-delete-your-data") {
      document.getElementById("how-to-delete-your-data")?.scrollIntoView();
    }
  }, [title]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <Stack
        width="100%"
        maxWidth="$contentWidth"
        alignSelf="center"
        gap="$xxl"
        paddingVertical="$xxl"
      >
        <Text
          variant="display"
          color="$colorStrong"
          role="heading"
          aria-level={1}
          wordWrap="break-word"
        >
          {title}
        </Text>
        {sections.map(({ title, paragraphs, ...anchor }) => (
          <Stack key={title} {...anchor} gap="$md">
            <Text
              variant="heading"
              color="$colorStrong"
              role="heading"
              aria-level={2}
            >
              {title}
            </Text>
            {paragraphs.map((paragraph) => (
              <Text key={paragraph} variant="body">
                {paragraph}
              </Text>
            ))}
          </Stack>
        ))}
        <Stack gap="$md">
          <Text
            variant="heading"
            color="$colorStrong"
            role="heading"
            aria-level={2}
          >
            {contactTitle}
          </Text>
          <Text variant="body">{instructions}</Text>
          <Stack gap="$xs">
            <Text
              render={<a href="mailto:info@qplatby.cz" />}
              color="$accentText"
              bold
            >
              info@qplatby.cz
            </Text>
            <Text variant="caption">
              Q platby s.r.o. · Košťálov 282, 512 02 Košťálov, CZ
            </Text>
          </Stack>
        </Stack>
      </Stack>
    </SiteLayout>
  );
}

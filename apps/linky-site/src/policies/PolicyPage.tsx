import { Button, Stack, Text } from "@linky-fit/ui";
import { useEffect, type ReactElement } from "react";
import { SiteLayout } from "../SiteLayout";
import type { SiteLocale } from "../sitePreferences";
import { useSiteLocale } from "../useSiteLocale";

type Policy = Record<
  SiteLocale,
  {
    title: string;
    sections: {
      title: string;
      paragraphs: (string | ReactElement)[];
      id?: string;
    }[];
  }
>;

const translation = {
  en: null,
  cs: {
    notice:
      "Toto je překlad. Při rozdílech má přednost anglický originál, pokud to zákon dovoluje.",
    action: "Přepnout na angličtinu",
  },
  de: {
    notice:
      "Dies ist eine Übersetzung. Bei Abweichungen gilt das englische Original, soweit gesetzlich zulässig.",
    action: "Auf Englisch wechseln",
  },
  sk: {
    notice:
      "Toto je preklad. Pri rozdieloch má prednosť anglický originál, ak to zákon dovoľuje.",
    action: "Prepnúť na angličtinu",
  },
};

const contact = {
  cs: [
    "Kontakt",
    "V Linky otevři Nastavení → Zpětná vazba nebo nám napiš e-mail.",
  ],
  de: [
    "Kontakt",
    "Öffne in Linky Einstellungen → Feedback oder schreib uns eine E-Mail.",
  ],
  en: ["Contact", "Use Settings → Feedback in Linky or email us."],
  sk: [
    "Kontakt",
    "V Linky otvor Nastavenia → Spätná väzba alebo nám napíš e-mail.",
  ],
} as const;

export function PolicyPage({ copy }: { copy: Policy }) {
  const [locale, setLocale] = useSiteLocale();
  const { title, sections } = copy[locale];
  const translationInfo = translation[locale];
  const [contactTitle, instructions] = contact[locale];

  useEffect(() => {
    document.title = `Linky · ${title.replaceAll("\u00ad", "")}`;
  }, [title]);

  useEffect(() => {
    if (location.hash === "#how-to-delete-your-data") {
      document.getElementById("how-to-delete-your-data")?.scrollIntoView();
    }
  }, []);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <Stack
        width="100%"
        maxWidth="$contentWidth"
        alignSelf="center"
        gap="$xxl"
        paddingVertical="$xxl"
      >
        <Stack gap="$sm">
          <Text
            variant="display"
            color="$colorStrong"
            role="heading"
            aria-level={1}
            wordWrap="break-word"
          >
            {title}
          </Text>
          {translationInfo && (
            <>
              <Text variant="body" color="$colorMuted">
                {translationInfo.notice}
              </Text>
              <Button
                size="sm"
                variant="ghost"
                icon="Languages"
                alignSelf="flex-start"
                onPress={() => setLocale("en")}
              >
                {translationInfo.action}
              </Button>
            </>
          )}
        </Stack>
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
              <Text
                key={typeof paragraph === "string" ? paragraph : paragraph.key}
                variant="body"
              >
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

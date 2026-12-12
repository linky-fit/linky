import * as UI from "@linky-fit/ui";
import { useEffect, type ReactNode } from "react";
import { PageHeader, SiteLayout } from "../SiteLayout";
import { useCopied, useSiteLocale, type SiteLocale } from "../sitePreferences";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const npub = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const copy: Record<SiteLocale, string> = {
  cs: "Zůstaňme v kontaktu|Sledujte Linky|Dejte nám hvězdičku|Kopírovat|Zkopírováno",
  en: "Stay in touch|Follow Linky|Give us a star|Copy|Copied",
  de: "Bleib in Kontakt|Folge Linky|Gib uns einen Stern|Kopieren|Kopiert",
  sk: "Zostaňme v kontakte|Sledujte Linky|Dajte nám hviezdičku|Kopírovať|Skopírované",
};

export default function FollowUsPage() {
  const [locale, setLocale] = useSiteLocale();
  const [copied, copyText] = useCopied();
  const [eyebrow = "", title = "", star = "", copyLbl = "", copiedLbl = ""] =
    copy[locale].split("|");
  useEffect(() => {
    document.title = title;
  }, [title]);

  const links: [string, string, string, string, ReactNode?][] = [
    ["https://x.com/LinkyFit", "/x.svg", "X", "@LinkyFit"],
    [
      "https://github.com/linky-fit/linky",
      "/github.svg",
      "GitHub",
      `${star} ★`,
    ],
    [
      `nostr:${npub}`,
      "/nostr.svg",
      "Nostr",
      npub,
      <UI.Button variant="secondary" size="sm" onPress={() => copyText(npub)}>
        {copied ? copiedLbl : copyLbl}
      </UI.Button>,
    ],
  ];

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content>
      <PageHeader eyebrow={eyebrow} title={title} />
      <UI.Card>
        {links.map(([href, icon, name, detail, action]) => {
          const ext = href.startsWith("https://");
          const link = (
            <a
              href={href}
              target={ext ? "_blank" : undefined}
              rel={ext ? "noreferrer" : undefined}
            />
          );
          const leading = (
            <UI.Image src={icon} width="$iconXl" height="$iconXl" aria-hidden />
          );
          const description = (
            <T variant="caption" color="$colorMuted" wordWrap="break-word">
              {detail}
            </T>
          );
          return (
            <R key={name} gap="$md">
              <S
                flex={1}
                render={link}
                hoverStyle={{ opacity: UI.opacity.dimmed }}
              >
                <UI.ListRow
                  leading={leading}
                  title={name}
                  description={description}
                  chevron={!action}
                />
              </S>
              {action}
            </R>
          );
        })}
      </UI.Card>
    </SiteLayout>
  );
}

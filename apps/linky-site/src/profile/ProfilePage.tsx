import { parseProfileGeneralStatus } from "@linky-fit/proxy-payment";
import * as UI from "@linky-fit/ui";
import { Option, Schema } from "effect";
import { useEffect } from "react";
import { Heading, SiteLayout } from "../SiteLayout";
import {
  linkyWebAppUrl,
  useSiteLocale,
  type SiteLocale,
} from "../sitePreferences";

const [S, R, T] = [UI.Stack, UI.Row, UI.Text];
const NS = Schema.NullOr(Schema.String);
const profile = Option.getOrNull(
  Schema.decodeUnknownOption(
    Schema.fromJsonString(
      Schema.NullOr(
        Schema.Struct({
          npub: Schema.String,
          name: NS,
          picture: NS,
          about: NS,
          lightningAddress: NS,
          status: NS,
        }),
      ),
    ),
  )(document.getElementById("shared-profile")?.textContent ?? ""),
);
const status = parseProfileGeneralStatus(profile?.status);
const copy: Record<SiteLocale, string> = {
  cs: "Otevřít v Linky|Poskytne|Profil nenalezen|Zkontrolujte odkaz, který jste dostali.",
  en: "Open in Linky|Provides|Profile not found|Check the link you received.",
  de: "In Linky öffnen|Bietet|Profil nicht gefunden|Prüfe den Link, den du bekommen hast.",
  sk: "Otvoriť v Linky|Poskytne|Profil sa nenašiel|Skontrolujte odkaz, ktorý ste dostali.",
};

export default function ProfilePage() {
  const [locale, setLocale] = useSiteLocale();
  const [openInLinky = "", provides = "", notFound = "", notFoundDetail = ""] =
    copy[locale].split("|");
  const name = profile
    ? (profile.name ?? `${profile.npub.slice(0, 10)}…${profile.npub.slice(-4)}`)
    : null;
  useEffect(() => {
    document.title = name ? `${name} · Linky` : notFound;
  }, [name, notFound]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale} content="sheet">
      {profile && name ? (
        <S testID="shared-profile" alignItems="center" gap="$xxl">
          <S alignItems="center" gap="$md">
            <UI.Avatar
              name={name}
              uri={profile.picture ?? undefined}
              size="lg"
            />
            <S alignItems="center" gap="$xs">
              <Heading textAlign="center">{name}</Heading>
              {profile.lightningAddress ? (
                <R gap="$xs">
                  <UI.Icon name="Zap" size="sm" color="$colorMuted" />
                  <T variant="label" color="$colorMuted">
                    {profile.lightningAddress}
                  </T>
                </R>
              ) : null}
            </S>
            {status.text ? (
              <T variant="title" color="$color" textAlign="center">
                {status.text}
              </T>
            ) : null}
            {status.currencies.length > 0 ? (
              <R gap="$sm" flexWrap="wrap" justifyContent="center">
                <T variant="label" color="$colorMuted">
                  {provides}
                </T>
                {status.currencies.map((c) => (
                  <UI.Pill key={c} label={c} tone="accent" size="sm" />
                ))}
              </R>
            ) : null}
          </S>
          {profile.about ? (
            <T color="$colorMuted" textAlign="center">
              {profile.about}
            </T>
          ) : null}
          <UI.Button
            icon="MessageCircle"
            alignSelf="stretch"
            onPress={() =>
              window.location.assign(`${linkyWebAppUrl}/#add/${profile.npub}`)
            }
          >
            {openInLinky}
          </UI.Button>
        </S>
      ) : (
        <UI.EmptyState
          icon="UserRound"
          title={notFound}
          description={notFoundDetail}
        />
      )}
    </SiteLayout>
  );
}

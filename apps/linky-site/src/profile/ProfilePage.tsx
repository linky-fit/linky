import { parseProfileGeneralStatus } from "@linky-fit/proxy-payment";
import {
  Avatar,
  Button,
  EmptyState,
  Icon,
  Pill,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { SiteLayout } from "../SiteLayout";
import type { SiteLocale } from "../sitePreferences";
import { useSiteLocale } from "../useSiteLocale";
import {
  profileLinks,
  formatShortNpub,
  readMobilePlatform,
  readSharedProfile,
  type SharedProfile,
} from "./sharedProfile";

interface ProfileCopy {
  openInLinky: string;
  openInBrowser: string;
  provides: string;
  notFound: string;
  notFoundDetail: string;
}

const copy: Record<SiteLocale, ProfileCopy> = {
  cs: {
    openInLinky: "Otevřít v Linky",
    openInBrowser: "Otevřít v prohlížeči",
    provides: "Poskytne",
    notFound: "Profil nenalezen",
    notFoundDetail: "Zkontrolujte odkaz, který jste dostali.",
  },
  en: {
    openInLinky: "Open in Linky",
    openInBrowser: "Open in browser",
    provides: "Provides",
    notFound: "Profile not found",
    notFoundDetail: "Check the link you received.",
  },
  de: {
    openInLinky: "In Linky öffnen",
    openInBrowser: "Im Browser öffnen",
    provides: "Bietet",
    notFound: "Profil nicht gefunden",
    notFoundDetail: "Prüfe den Link, den du bekommen hast.",
  },
  sk: {
    openInLinky: "Otvoriť v Linky",
    openInBrowser: "Otvoriť v prehliadači",
    provides: "Poskytne",
    notFound: "Profil sa nenašiel",
    notFoundDetail: "Skontrolujte odkaz, ktorý ste dostali.",
  },
};

const profile = readSharedProfile();
const status = parseProfileGeneralStatus(profile?.status);

function ProfileView({
  copy,
  profile,
}: {
  copy: ProfileCopy;
  profile: SharedProfile;
}) {
  const { app, web } = profileLinks(
    profile.npub,
    readMobilePlatform(navigator),
  );
  const [triedApp, setTriedApp] = useState(false);
  const name = profile.name ?? formatShortNpub(profile.npub);
  return (
    <Stack testID="shared-profile" alignItems="center" gap="$xxl">
      <Stack alignItems="center" gap="$md">
        <Avatar name={name} uri={profile.picture ?? undefined} size="lg" />
        <Stack alignItems="center" gap="$xs">
          <Text
            variant="display"
            color="$colorStrong"
            textAlign="center"
            role="heading"
            aria-level={1}
          >
            {name}
          </Text>
          {profile.lightningAddress ? (
            <Row gap="$xs">
              <Icon name="Zap" size="sm" color="$colorMuted" />
              <Text variant="label" color="$colorMuted">
                {profile.lightningAddress}
              </Text>
            </Row>
          ) : null}
        </Stack>
        {status.text ? (
          <Text variant="title" color="$color" textAlign="center">
            {status.text}
          </Text>
        ) : null}
        {status.currencies.length > 0 ? (
          <Row gap="$sm" flexWrap="wrap" justifyContent="center">
            <Text variant="label" color="$colorMuted">
              {copy.provides}
            </Text>
            {status.currencies.map((currency) => (
              <Pill key={currency} label={currency} tone="accent" size="sm" />
            ))}
          </Row>
        ) : null}
      </Stack>
      {profile.about ? (
        <Text color="$colorMuted" textAlign="center">
          {profile.about}
        </Text>
      ) : null}
      <Stack alignSelf="stretch" gap="$sm">
        <Button
          icon="MessageCircle"
          onPress={() => {
            setTriedApp(app !== null);
            window.location.assign(app ?? web);
          }}
        >
          {copy.openInLinky}
        </Button>
        {/* A page cannot tell that iOS had no app to open. */}
        {triedApp ? (
          <Button
            variant="secondary"
            onPress={() => window.location.assign(web)}
          >
            {copy.openInBrowser}
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
}

function ProfilePage() {
  const [locale, setLocale] = useSiteLocale();
  const activeCopy = copy[locale];

  useEffect(() => {
    document.title = profile
      ? `${profile.name ?? formatShortNpub(profile.npub)} · Linky`
      : activeCopy.notFound;
  }, [activeCopy.notFound]);

  return (
    <SiteLayout locale={locale} onLocaleChange={setLocale}>
      <Stack
        width="100%"
        maxWidth="$sheetWidth"
        alignSelf="center"
        paddingVertical="$huge"
      >
        {profile ? (
          <ProfileView copy={activeCopy} profile={profile} />
        ) : (
          <EmptyState
            icon="UserRound"
            title={activeCopy.notFound}
            description={activeCopy.notFoundDetail}
          />
        )}
      </Stack>
    </SiteLayout>
  );
}

export default ProfilePage;

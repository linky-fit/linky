import { Option, Schema } from "effect";
import { linkyWebAppUrl } from "../linkyWebApp";

const SharedProfile = Schema.fromJsonString(
  Schema.NullOr(
    Schema.Struct({
      npub: Schema.String,
      name: Schema.NullOr(Schema.String),
      picture: Schema.NullOr(Schema.String),
      about: Schema.NullOr(Schema.String),
      lightningAddress: Schema.NullOr(Schema.String),
      status: Schema.NullOr(Schema.String),
    }),
  ),
);

export type SharedProfile = NonNullable<typeof SharedProfile.Type>;

/** The profile `api/profile.ts` rendered into the page, or null when it found none. */
export const readSharedProfile = (): SharedProfile | null =>
  Option.getOrNull(
    Schema.decodeUnknownOption(SharedProfile)(
      document.getElementById("shared-profile")?.textContent ?? "",
    ),
  );

type MobilePlatform = "android" | "ios";

export const readMobilePlatform = ({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, "userAgent" | "maxTouchPoints">): MobilePlatform | null => {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  // iPadOS reports itself as a Mac; no Mac has a touch screen.
  return /macintosh/i.test(userAgent) && maxTouchPoints > 1 ? "ios" : null;
};

/** `app` opens the native app; Android falls back to `web` by itself, iOS needs `openAppOrWeb`. */
export const profileLinks = (npub: string, platform: MobilePlatform | null) => {
  const web = `${linkyWebAppUrl}/#add/${npub}`;
  const app = {
    android: `intent://add/${npub}#Intent;scheme=linky;package=fit.linky.app;S.browser_fallback_url=${encodeURIComponent(web)};end`,
    ios: `linky://add/${npub}`,
  };
  return { app: platform && app[platform], web };
};

// Long enough to confirm Safari's "Open in Linky?" prompt, which leaves the page visible.
const APP_OPEN_TIMEOUT_MS = 3000;

/** Opens the native app, or the web app when the page is still visible after the timeout. */
export const openAppOrWeb = ({ app, web }: { app: string; web: string }) => {
  const fallback = setTimeout(
    () => window.location.assign(web),
    APP_OPEN_TIMEOUT_MS,
  );
  document.addEventListener("visibilitychange", () => clearTimeout(fallback), {
    once: true,
  });
  window.location.assign(app);
};

export const formatShortNpub = (npub: string): string =>
  `${npub.slice(0, 10)}…${npub.slice(-4)}`;

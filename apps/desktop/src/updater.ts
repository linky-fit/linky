import { Schema } from "effect";
import type { Channel } from "./channel";

const RELEASES_URL = "https://api.github.com/repos/linky-fit/linky/releases";
const DMG_NAME = "linky-mac-arm64.dmg";
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

const LatestRelease = Schema.Struct({
  tag_name: Schema.String,
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      label: Schema.optional(Schema.NullOr(Schema.String)),
      browser_download_url: Schema.String,
    }),
  ),
});

export interface AvailableUpdate {
  version: string;
  downloadUrl: string;
}

// Numeric collation orders CalVer parts as numbers, so 26.10.1 > 26.9.21.
const isNewer = (candidate: string, current: string) =>
  candidate.localeCompare(current, "en", { numeric: true }) > 0;

export const fetchAvailableUpdate = async (
  channel: Channel,
  current: string,
): Promise<AvailableUpdate | null> => {
  const feed = channel === "Nightly" ? "tags/desktop-nightly" : "latest";
  const response = await fetch(`${RELEASES_URL}/${feed}`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const release = Schema.decodeUnknownSync(LatestRelease)(
    await response.json(),
  );
  const dmg = release.assets.find(({ name }) => name === DMG_NAME);
  if (!dmg) return null;

  const downloadUrl = dmg.browser_download_url;
  const installedBuild = current.split("-nightly.")[1];
  if (channel === "Nightly") {
    if (release.tag_name !== "desktop-nightly") return null;
    const match = dmg.label?.match(/^(\d+\.\d+\.\d+-nightly\.(\d+)) /);
    if (!match || Number(match[2]) <= Number(installedBuild ?? 0)) return null;
    return { version: match[1], downloadUrl };
  }

  const version = release.tag_name.match(/^linky-v(\d+\.\d+\.\d+)$/)?.[1];
  return version && (installedBuild || isNewer(version, current))
    ? { version, downloadUrl }
    : null;
};

/** Reports each newer release once, checking on start and every few hours. */
export const watchForUpdates = (
  fetchUpdate: () => Promise<AvailableUpdate | null>,
  onUpdate: (update: AvailableUpdate) => void,
) => {
  let reportedVersion: string | null = null;
  const check = () =>
    fetchUpdate().then(
      (update) => {
        if (!update || update.version === reportedVersion) return;
        reportedVersion = update.version;
        onUpdate(update);
      },
      (error: unknown) => {
        console.warn("[linky][desktop] update check failed", error);
      },
    );
  void check();
  setInterval(() => void check(), CHECK_INTERVAL_MS);
};

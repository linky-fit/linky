import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const origins = {
  Production: "https://app.linky.fit",
  Nightly: "https://nightly.app.linky.fit",
};
export type Channel = keyof typeof origins;

export const desktopChannel = (
  userData: string,
  override: string | undefined,
) => {
  const marker = path.join(userData, "desktop-nightly");
  const channel: Channel = existsSync(marker) ? "Nightly" : "Production";
  const target: Channel = channel === "Nightly" ? "Production" : "Nightly";
  return {
    channel,
    target,
    appUrl: new URL(override ?? origins[channel]),
    switchChannel: () => {
      if (target === "Nightly") writeFileSync(marker, "");
      else rmSync(marker, { force: true });
    },
  };
};

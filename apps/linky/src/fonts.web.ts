import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Asset } from "expo-asset";
import { useEffect, useState } from "react";

/** Room for a slow connection (1.6 Mbps takes 0.8 s), well before the boot's 15 s watchdog reports a stuck font as a failed start. */
export const FONT_WAIT_MS = 3_000;

const requestFonts = () =>
  Promise.all(
    Object.entries({
      400: Manrope_400Regular,
      600: Manrope_600SemiBold,
      700: Manrope_700Bold,
    }).map(([weight, source]) =>
      new FontFace("Manrope", `url("${Asset.fromModule(source).uri}")`, {
        weight,
      }).load(),
    ),
  );

const giveUp = async (): Promise<never> => {
  await sleep(FONT_WAIT_MS);
  throw new Error(`Still loading after ${FONT_WAIT_MS} ms`);
};

/** All weights or none: a missing one would show its text in another weight, and one added late would move a screen already in use. */
const loadManrope = async (): Promise<void> => {
  try {
    const fonts = await Promise.race([requestFonts(), giveUp()]);
    fonts.forEach((font) => document.fonts.add(font));
  } catch (error) {
    reportAppLog({
      tag: "boot.fontsMissing",
      summary: "Opened in the fallback font because Manrope did not load",
      payload: { error: getUnknownErrorMessage(error, "unknown") },
    });
  }
};

/** Never reports an error: without Manrope the app opens in the fallback font. */
export function useManrope(): readonly [ready: boolean, error: null] {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void loadManrope().then(() => setReady(true));
  }, []);
  return [ready, null];
}

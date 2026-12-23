import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { Asset } from "expo-asset";
import { useEffect, useState } from "react";

/** The page preloads the fonts (scripts/indexHtml.ts), so one still missing this long after the scripts ran is stuck. */
export const FONT_WAIT_MS = 1_000;

const faces = Object.entries({
  400: Manrope_400Regular,
  600: Manrope_600SemiBold,
  700: Manrope_700Bold,
});

const loadManrope = async (): Promise<void> => {
  const missing = new Set(faces.map(([weight]) => weight));
  let opened = false;
  const loads = faces.map(async ([weight, source]) => {
    const { uri } = Asset.fromModule(source);
    const face = new FontFace("Manrope", `url("${uri}")`, { weight });
    await face.load();
    // Swapping the font under a screen already in use would move its buttons.
    if (opened) return;
    document.fonts.add(face);
    missing.delete(weight);
  });
  await Promise.race([Promise.allSettled(loads), sleep(FONT_WAIT_MS)]);
  opened = true;
  if (missing.size > 0)
    reportAppLog({
      tag: "boot.fontsMissing",
      summary: `Opened with a fallback font: Manrope ${[...missing].join(", ")} did not load`,
      payload: { weights: [...missing] },
    });
};

/** Never reports an error: without Manrope the app opens in the fallback font. */
export function useManrope(): readonly [ready: boolean, error: null] {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void loadManrope().then(() => setReady(true));
  }, []);
  return [ready, null];
}

import { useEffect, useState } from "react";
import { Asset } from "expo-asset";
import {
  Manrope_400Regular,
  Manrope_600SemiBold,
  Manrope_700Bold,
} from "@expo-google-fonts/manrope";

export function useBookFonts() {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let active = true;
    const faces = Object.entries({
      400: Manrope_400Regular,
      600: Manrope_600SemiBold,
      700: Manrope_700Bold,
    }).map(
      ([weight, src]) =>
        new FontFace("Manrope", `url("${Asset.fromModule(src).uri}")`, {
          weight,
        }),
    );
    Promise.all(faces.map((f) => f.load())).then(
      (fonts) => {
        if (!active) return;
        fonts.forEach((f) => document.fonts.add(f));
        setLoaded(true);
      },
      (e: Error) => {
        if (active) setError(e);
      },
    );
    return () => {
      active = false;
      faces.forEach((f) => document.fonts.delete(f));
    };
  }, []);
  return [loaded, error] as const;
}

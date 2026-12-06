import { useEffect, useRef, useState } from "react";
import { SvgXml } from "react-native-svg";
import { Image } from "tamagui";
import { fetchCachedSvg, getCachedSvg } from "./avatar-photo-cache";

export interface AvatarPhotoProps {
  uri: string;
  onError: () => void;
}

const isSvgUri = (uri: string): boolean => {
  try {
    return /(\.|\/)svg$/iu.test(new URL(uri).pathname);
  } catch {
    return false;
  }
};

/** Draws the SVG at `uri`, ignoring answers to the requests of earlier `uri`s. */
function SvgPhoto({ uri, onError }: AvatarPhotoProps) {
  const cached = getCachedSvg(uri);
  const [loaded, setLoaded] = useState<{
    readonly uri: string;
    readonly xml: string;
  } | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  useEffect(() => {
    if (getCachedSvg(uri) !== undefined) return;
    let current = true;
    fetchCachedSvg(uri).then(
      (text) => current && setLoaded({ uri, xml: text }),
      () => current && onErrorRef.current(),
    );
    return () => {
      current = false;
    };
  }, [uri]);
  const xml = cached ?? (loaded?.uri === uri ? loaded.xml : null);
  return <SvgXml xml={xml} width="100%" height="100%" />;
}

/** React Native's `Image` cannot draw SVG, such as a generated avatar, so react-native-svg draws those. */
export function AvatarPhoto({ uri, onError }: AvatarPhotoProps) {
  return isSvgUri(uri) ? (
    <SvgPhoto uri={uri} onError={onError} />
  ) : (
    <Image
      src={uri}
      width="100%"
      height="100%"
      objectFit="cover"
      aria-hidden
      onError={onError}
    />
  );
}

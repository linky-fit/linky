import { useEffect, useRef, useState } from "react";
import { SvgXml } from "react-native-svg";
import { Image } from "tamagui";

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

const fetchSvg = async (uri: string): Promise<string> => {
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`${uri} answered ${response.status}`);
  return response.text();
};

/** Draws the SVG at `uri`, ignoring answers to the requests of earlier `uri`s. */
function SvgPhoto({ uri, onError }: AvatarPhotoProps) {
  const [xml, setXml] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  useEffect(() => {
    let current = true;
    fetchSvg(uri).then(
      (text) => current && setXml(text),
      () => current && onErrorRef.current(),
    );
    return () => {
      current = false;
    };
  }, [uri]);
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

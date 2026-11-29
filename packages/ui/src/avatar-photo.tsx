import { useCallback, useEffect, useRef } from "react";
import { SvgUri } from "react-native-svg";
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

/** React Native's `Image` cannot draw SVG, such as a generated avatar, so react-native-svg draws those. */
export function AvatarPhoto({ uri, onError }: AvatarPhotoProps) {
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  // SvgUri fetches again whenever its onError changes.
  const fail = useCallback(() => onErrorRef.current(), []);
  return isSvgUri(uri) ? (
    <SvgUri uri={uri} width="100%" height="100%" onError={fail} />
  ) : (
    <Image
      src={uri}
      width="100%"
      height="100%"
      objectFit="cover"
      aria-hidden
      onError={fail}
    />
  );
}

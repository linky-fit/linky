import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  findNodeHandle,
  Image as NativeImage,
  Platform,
  View,
} from "react-native";
import { SvgXml } from "react-native-svg";
import { Image } from "tamagui";
import {
  avatarPhotoLoaded,
  fetchCachedSvg,
  getCachedSvg,
} from "./avatar-photo-cache";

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
  const surface = useRef<ComponentRef<typeof View>>(null);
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
  if (!xml) return null;
  const picture = <SvgXml xml={xml} width="100%" height="100%" />;
  if (Platform.OS !== "android") return picture;
  return (
    <View
      key={uri}
      ref={surface}
      collapsable={false}
      style={{ width: "100%", height: "100%" }}
      onLayout={() => avatarPhotoLoaded(uri, findNodeHandle(surface.current))}
    >
      {picture}
    </View>
  );
}

/** React Native's `Image` cannot draw SVG, such as a generated avatar, so react-native-svg draws those. */
export function AvatarPhoto({ uri, onError }: AvatarPhotoProps) {
  const photo = useRef<ComponentRef<typeof NativeImage>>(null);
  if (isSvgUri(uri)) return <SvgPhoto uri={uri} onError={onError} />;
  if (Platform.OS === "android") {
    return (
      <NativeImage
        key={uri}
        ref={photo}
        source={{ uri }}
        style={{ width: "100%", height: "100%" }}
        fadeDuration={0}
        onLoad={() => avatarPhotoLoaded(uri, findNodeHandle(photo.current))}
        aria-hidden
        onError={onError}
      />
    );
  }
  return (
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

import { Image } from "expo-image";
import { type ComponentRef, useMemo, useRef } from "react";
import { findNodeHandle, Platform, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { avatarPhotoLoaded } from "./avatar-photo-cache";
import { generatedAvatar } from "./generated-avatar";

export interface AvatarPhotoProps {
  uri: string;
  onError: () => void;
}

const launchWeek = Math.floor(Date.now() / (7 * 24 * 60 * 60 * 1000));

export function AvatarPhoto({ uri, onError }: AvatarPhotoProps) {
  const surface = useRef<ComponentRef<typeof View>>(null);
  const xml = useMemo(() => generatedAvatar(uri), [uri]);
  const loaded = () => {
    if (Platform.OS === "android")
      avatarPhotoLoaded(uri, findNodeHandle(surface.current));
  };
  const remote = /^https?:\/\//i.test(uri);
  // Blossom URLs change with the bytes. Other hosts may replace a picture in place.
  const source =
    remote && !/\/[a-f0-9]{64}(?:\.\w+)?$/i.test(uri)
      ? { uri, cacheKey: `${uri}#week=${launchWeek}` }
      : { uri };
  return (
    <View
      key={uri}
      ref={surface}
      collapsable={false}
      style={{ width: "100%", height: "100%" }}
      onLayout={xml ? loaded : undefined}
    >
      {xml ? (
        <SvgXml xml={xml} width="100%" height="100%" />
      ) : (
        <Image
          source={source}
          cachePolicy={remote ? "memory-disk" : "none"}
          style={{ width: "100%", height: "100%" }}
          contentFit="cover"
          accessible={false}
          onDisplay={loaded}
          onError={onError}
        />
      )}
    </View>
  );
}

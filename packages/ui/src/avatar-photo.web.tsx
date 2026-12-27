import { Image } from "tamagui";
import { useMemo } from "react";
import { generatedAvatar } from "./generated-avatar";
import type { AvatarPhotoProps } from "./avatar-photo";

export function AvatarPhoto({ uri, onError }: AvatarPhotoProps) {
  const src = useMemo(() => {
    const svg = generatedAvatar(uri);
    return svg ? "data:image/svg+xml," + encodeURIComponent(svg) : uri;
  }, [uri]);
  return (
    <Image
      src={src}
      width="100%"
      height="100%"
      objectFit="cover"
      aria-hidden
      onError={onError}
    />
  );
}

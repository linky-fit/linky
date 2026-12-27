type PhotoListener = (uri: string, viewTag: number) => void;
let listener: PhotoListener | undefined;

export function observeAvatarPhotos(onLoad: PhotoListener) {
  listener = onLoad;
  return () => {
    if (listener === onLoad) listener = undefined;
  };
}

export function avatarPhotoLoaded(uri: string, tag: number | null | undefined) {
  if (tag != null) listener?.(uri, tag);
}

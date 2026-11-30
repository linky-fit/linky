import type { PrivateImage } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Icon, Image, LoadingState, Stack, Text } from "@linky-fit/ui";
import { useEffect, useState, type ReactNode } from "react";
import { decryptedImagesAtom, imageReferenceKey } from "./decryptedImages";

type Loaded =
  | { readonly key: string; readonly uri: string }
  | { readonly key: string; readonly failed: true };

/** The photo decrypted as a `data:` URI; null while it loads. */
const useDecryptedUri = (source: PrivateImage) => {
  const key = imageReferenceKey(source);
  const latest = useLatest(source);
  const cache = useAtomValue(decryptedImagesAtom);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let cancelled = false;
    cache.load(latest.current).then(
      (uri) => !cancelled && setLoaded({ key, uri }),
      () => !cancelled && setLoaded({ key, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [cache, key, latest]);
  return loaded?.key === key ? loaded : null;
};

const aspectRatioOf = ({ width, height }: PrivateImage): number =>
  width && height ? width / height : 4 / 3;

/** A listing's photo, full width and rounded, shown whole once decrypted. */
export function ListingImage({
  source,
  label,
}: {
  readonly source: PrivateImage;
  readonly label: string;
}) {
  const { t } = useTranslation();
  const loaded = useDecryptedUri(source);
  return (
    <Stack
      width="100%"
      aspectRatio={aspectRatioOf(source)}
      maxHeight="$device"
      borderRadius="$card"
      overflow="hidden"
      alignItems="center"
      justifyContent="center"
      backgroundColor="$neutralSoft"
      testID="listing-image"
    >
      {loaded === null ? (
        <LoadingState label={t("chatImageDecrypting")} />
      ) : "uri" in loaded ? (
        <Image
          src={loaded.uri}
          aria-label={label}
          role="img"
          width="100%"
          height="100%"
          objectFit="contain"
        />
      ) : (
        <Text variant="caption" color="$colorMuted">
          {t("chatImageLoadFailed")}
        </Text>
      )}
    </Stack>
  );
}

function ThumbnailFrame({
  children,
  testID,
}: {
  readonly children: ReactNode;
  readonly testID: string;
}) {
  return (
    <Stack
      width="$row"
      height="$row"
      borderRadius="$sm"
      overflow="hidden"
      alignItems="center"
      justifyContent="center"
      backgroundColor="$neutralSoft"
      testID={testID}
    >
      {children}
    </Stack>
  );
}

function LoadedThumbnail({
  source,
  label,
}: {
  readonly source: PrivateImage;
  readonly label: string;
}) {
  const loaded = useDecryptedUri(source);
  return (
    <ThumbnailFrame testID="listing-thumbnail">
      {loaded !== null && "uri" in loaded ? (
        <Image
          src={loaded.uri}
          aria-label={label}
          width="100%"
          height="100%"
          objectFit="cover"
        />
      ) : (
        <Icon name="Package" color="$colorMuted" />
      )}
    </ThumbnailFrame>
  );
}

/** A listing's photo as a small square for a list row; a placeholder without one and until it is decrypted. */
export function ListingThumbnail({
  source,
  label,
}: {
  readonly source: PrivateImage | null;
  readonly label: string;
}) {
  return source ? (
    <LoadedThumbnail source={source} label={label} />
  ) : (
    <ThumbnailFrame testID="listing-placeholder">
      <Icon name="Package" color="$colorMuted" />
    </ThumbnailFrame>
  );
}

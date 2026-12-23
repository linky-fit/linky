import type { PrivateImage } from "@linky-fit/linkstr";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Icon, Image, LoadingState, Stack } from "@linky-fit/ui";
import type { ReactNode } from "react";
import { AttachmentLoadFailed } from "../files/AttachmentLoadFailed";
import { useDecryptedUri } from "../files/useDecryptedUri";
import { useRetryOnReconnect } from "../files/useRetryOnReconnect";

const aspectRatioOf = ({ width, height }: PrivateImage): number =>
  width && height ? width / height : 4 / 3;

/** A listing's photo, full width and rounded, shown whole once decrypted. */
export function ListingImage({
  source,
  label,
  onPress,
}: {
  readonly source: PrivateImage;
  readonly label: string;
  readonly onPress?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const loaded = useDecryptedUri(source);
  if (loaded !== null && !("uri" in loaded))
    return (
      <AttachmentLoadFailed
        title={t("chatImageLoadFailed")}
        onRetry={loaded.retry}
      />
    );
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
      onPress={onPress}
    >
      {loaded === null ? (
        <LoadingState label={t("chatImageDecrypting")} />
      ) : (
        <Image
          src={loaded.uri}
          aria-label={label}
          role="img"
          width="100%"
          height="100%"
          objectFit="contain"
        />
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

function FailedThumbnail({ onRetry }: { readonly onRetry: () => void }) {
  useRetryOnReconnect(onRetry);
  return <Icon name="Package" color="$colorMuted" />;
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
      {loaded === null ? (
        <Icon name="Package" color="$colorMuted" />
      ) : "uri" in loaded ? (
        <Image
          src={loaded.uri}
          aria-label={label}
          width="100%"
          height="100%"
          objectFit="cover"
        />
      ) : (
        <FailedThumbnail onRetry={loaded.retry} />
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

/** A photo picked for the listing and not uploaded yet, shown whole as the Vite app shows it. */
export function PickedListingImage({
  uri,
  label,
}: {
  readonly uri: string;
  readonly label: string;
}) {
  return (
    <Stack
      width="100%"
      aspectRatio={4 / 3}
      maxHeight="$device"
      borderRadius="$card"
      overflow="hidden"
      alignItems="center"
      justifyContent="center"
      backgroundColor="$neutralSoft"
      testID="listing-image"
    >
      <Image
        src={uri}
        aria-label={label}
        role="img"
        width="100%"
        height="100%"
        objectFit="contain"
      />
    </Stack>
  );
}

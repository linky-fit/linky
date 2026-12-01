import type { DecodedImage } from "@linky-fit/linky-core/lib/privateImageUpload";
import type { AvatarCrop } from "./avatarCrop";
import { createSquareAvatarDataUrl } from "./avatarImage.web";
import { decodeImageInBrowser } from "./jpegImage.web";
import type { StagedFile } from "./stagedFile";

const blobOf = (file: StagedFile): Blob => {
  if (file.blob === null) throw new Error("image-load-failed");
  return file.blob;
};

export const decodeStagedImage = (file: StagedFile): Promise<DecodedImage> =>
  decodeImageInBrowser(blobOf(file));

/** The square avatar of a picked photo, drawn on a canvas as the Vite app draws it. */
export const squareAvatarDataUrl = (
  file: StagedFile,
  _size: { readonly width: number; readonly height: number },
  crop?: AvatarCrop,
): Promise<string> => createSquareAvatarDataUrl(blobOf(file), crop);

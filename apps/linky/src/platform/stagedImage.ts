import type {
  DecodedImage,
  EncodedJpeg,
} from "@linky-fit/linky-core/lib/privateImageUpload";
import { File } from "expo-file-system";
import {
  FlipType,
  ImageManipulator,
  SaveFormat,
  type ImageManipulatorContext,
} from "expo-image-manipulator";
import {
  AVATAR_SIZE_PX,
  squareAvatarCrop,
  type AvatarCrop,
} from "./avatarCrop";
import type { StagedFile } from "./stagedFile";

const sourceOf = (file: StagedFile): string => {
  if (file.uri === null) throw new Error("image-load-failed");
  return file.uri;
};

/**
 * Renders the edited image and reads it back as JPEG bytes, deleting the
 * file the image tools wrote, so no re-encoded copy stays in the cache.
 */
const renderJpeg = async (
  context: ImageManipulatorContext,
  quality: number,
  base64 = false,
): Promise<{ readonly bytes: Uint8Array; readonly base64?: string }> => {
  const image = await context.renderAsync();
  try {
    const saved = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress: quality,
      base64,
    });
    const written = new File(saved.uri);
    try {
      return {
        bytes: await written.bytes(),
        ...(saved.base64 === undefined ? {} : { base64: saved.base64 }),
      };
    } finally {
      if (written.exists) written.delete();
    }
  } finally {
    image.release();
    context.release();
  }
};

/** Decodes a picked image with the platform's image tools; a JPEG they write carries no EXIF or location. */
export const decodeStagedImage = async (
  file: StagedFile,
): Promise<DecodedImage> => {
  const uri = sourceOf(file);
  const context = ImageManipulator.manipulate(uri);
  const decoded = await context.renderAsync().catch(() => {
    throw new Error("image-load-failed");
  });
  const { width, height } = decoded;
  decoded.release();
  context.release();
  if (!width || !height) throw new Error("chat-image-invalid");
  return {
    width,
    height,
    toJpeg: async (
      targetWidth,
      targetHeight,
      quality,
    ): Promise<EncodedJpeg> => {
      const { bytes } = await renderJpeg(
        ImageManipulator.manipulate(uri).resize({
          width: targetWidth,
          height: targetHeight,
        }),
        quality,
      );
      return { size: bytes.byteLength, bytes: async () => bytes };
    },
  };
};

/** The square avatar of a picked photo or a selfie, 512 px, as a JPEG `data:` URL; a selfie is mirrored as its preview was. */
export const squareAvatarDataUrl = async (
  file: StagedFile,
  { width, height }: { readonly width: number; readonly height: number },
  crop?: AvatarCrop,
  mirrored = false,
): Promise<string> => {
  const { sx, sy, side } = squareAvatarCrop(width, height, crop);
  const context = ImageManipulator.manipulate(sourceOf(file))
    .crop({ originX: sx, originY: sy, width: side, height: side })
    .resize({ width: AVATAR_SIZE_PX, height: AVATAR_SIZE_PX });
  const { base64 } = await renderJpeg(
    mirrored ? context.flip(FlipType.Horizontal) : context,
    0.85,
    true,
  );
  if (base64 === undefined) throw new Error("Image encode failed");
  return `data:image/jpeg;base64,${base64}`;
};

import type {
  DecodedImage,
  EncodedJpeg,
} from "@linky-fit/linky-core/lib/privateImageUpload";
import { File } from "expo-file-system";
import {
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

const renderJpeg = async (
  ctx: ImageManipulatorContext,
  compress: number,
  base64 = false,
) => {
  const image = await ctx.renderAsync();
  try {
    const saved = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress,
      base64,
    });
    const written = new File(saved.uri);
    try {
      return {
        bytes: await written.bytes(),
        ...(saved.base64 ? { base64: saved.base64 } : {}),
      };
    } finally {
      if (written.exists) written.delete();
    }
  } finally {
    image.release();
    ctx.release();
  }
};

export const decodeStagedImage = async (
  file: StagedFile,
): Promise<DecodedImage> => {
  const uri = sourceOf(file);
  const ctx = ImageManipulator.manipulate(uri);
  const decoded = await ctx.renderAsync().catch(() => {
    throw new Error("image-load-failed");
  });
  const { width, height } = decoded;
  decoded.release();
  ctx.release();
  if (!width || !height) throw new Error("chat-image-invalid");
  return {
    width,
    height,
    toJpeg: async (w, h, q): Promise<EncodedJpeg> => {
      const { bytes } = await renderJpeg(
        ImageManipulator.manipulate(uri).resize({ width: w, height: h }),
        q,
      );
      return { size: bytes.byteLength, bytes: async () => bytes };
    },
  };
};

export const squareAvatarDataUrl = async (
  file: StagedFile,
  { width, height }: { readonly width: number; readonly height: number },
  crop?: AvatarCrop,
): Promise<string> => {
  const { sx, sy, side } = squareAvatarCrop(width, height, crop);
  const { base64 } = await renderJpeg(
    ImageManipulator.manipulate(sourceOf(file))
      .crop({ originX: sx, originY: sy, width: side, height: side })
      .resize({ width: AVATAR_SIZE_PX, height: AVATAR_SIZE_PX }),
    0.85,
    true,
  );
  if (base64 === undefined) throw new Error("Image encode failed");
  return `data:image/jpeg;base64,${base64}`;
};

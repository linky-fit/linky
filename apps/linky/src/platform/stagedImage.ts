import type {
  DecodedImage,
  EncodedJpeg,
} from "@linky-fit/linky-core/lib/privateImageUpload";
import {
  AVATAR_SIZE_PX,
  squareAvatarCrop,
  type AvatarCrop,
} from "./avatarCrop";
import type { StagedFile } from "./stagedFile";

const loadImage = async (blob: Blob): Promise<HTMLImageElement> => {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image-load-failed"));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
};

const blobOf = (file: StagedFile): Blob => {
  if (file.blob === null) throw new Error("image-load-failed");
  return file.blob;
};

export const decodeStagedImage = async (
  file: StagedFile,
): Promise<DecodedImage> => {
  const img = await loadImage(blobOf(file));
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) throw new Error("chat-image-invalid");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("chat-image-canvas-unavailable");
  return {
    width,
    height,
    toJpeg: async (w, h, quality): Promise<EncodedJpeg> => {
      canvas.width = w;
      canvas.height = h;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise<Blob>((res, rej) =>
        canvas.toBlob(
          (b) => (b ? res(b) : rej(new Error("image-encode-failed"))),
          "image/jpeg",
          quality,
        ),
      );
      return {
        size: blob.size,
        bytes: async () => new Uint8Array(await blob.arrayBuffer()),
      };
    },
  };
};

export const squareAvatarDataUrl = async (
  file: StagedFile,
  _size: { readonly width: number; readonly height: number },
  crop?: AvatarCrop,
): Promise<string> => {
  const blob = blobOf(file);
  if (!blob.type.startsWith("image/")) throw new Error("Unsupported file");
  const img = await loadImage(blob);
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  if (!sw || !sh) throw new Error("Invalid image");
  const { sx, sy, side } = squareAvatarCrop(sw, sh, crop);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE_PX;
  canvas.height = AVATAR_SIZE_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not available");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);
  return canvas.toDataURL("image/jpeg", 0.85);
};

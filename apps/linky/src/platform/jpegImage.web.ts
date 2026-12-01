import type {
  DecodedImage,
  EncodedJpeg,
} from "@linky-fit/linky-core/lib/privateImageUpload";

const loadImage = async (file: Blob): Promise<HTMLImageElement> => {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("image-load-failed"));
      image.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const canvasToBlob = async (
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> =>
  await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("image-encode-failed"));
      },
      type,
      quality,
    );
  });

/** Decodes a picked image once and draws it onto one canvas for every JPEG size tried. */
export const decodeImageInBrowser = async (
  file: Blob,
): Promise<DecodedImage> => {
  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error("chat-image-invalid");

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("chat-image-canvas-unavailable");

  return {
    width: sourceWidth,
    height: sourceHeight,
    toJpeg: async (width, height, quality): Promise<EncodedJpeg> => {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, width, height);

      const blob = await canvasToBlob(canvas, "image/jpeg", quality);
      return {
        size: blob.size,
        bytes: async () => new Uint8Array(await blob.arrayBuffer()),
      };
    },
  };
};

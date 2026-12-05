import { pickFiles } from "../platform/fileTransfer.web";
import type { PickedScanImage } from "./pickScanImage";
import { createQrDecoder } from "./qrDecode.web";

export type { PickedScanImage };

const loadImage = async (file: File): Promise<HTMLImageElement> => {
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

/** Lets the user pick a picture and reads the QR code in it whole, as the Vite app does. */
export const pickScanImage = async (): Promise<PickedScanImage> => {
  const [file] = await pickFiles({ accept: "image/*" });
  if (file === undefined) return { _tag: "Cancelled" };
  try {
    const image = await loadImage(file);
    const decode = await createQrDecoder();
    const text = await decode(
      image,
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
    );
    return text ? { _tag: "Code", text } : { _tag: "Unreadable" };
  } catch {
    return { _tag: "Unreadable" };
  }
};

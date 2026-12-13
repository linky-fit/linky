import type { DecodedImage, EncodedJpeg } from "@linky-fit/linky-core/lib/chat";
import type { FileExport } from "@linky-fit/linky-core/react/settings";
import { parseBankPayment } from "@linky-fit/proxy-payment";
import {
  downloadFileInBrowser,
  pickFiles as pickBrowserFiles,
} from "./browserMedia.web";
import * as P from "./platformShared";
export const { stageBrowserFile } = P;
export const appDataFiles = {
  save: async (file: FileExport): Promise<void> =>
    downloadFileInBrowser(file.blob, file.fileName),
  pickText: async () =>
    (
      await pickBrowserFiles({
        accept: ".txt,.json,application/json,text/plain",
      })
    )[0] ?? null,
};
export interface ExportedFile {
  readonly bytes: Uint8Array | string;
  readonly fileName: string;
  readonly type: string;
  readonly title: string;
}
export const canShareFiles = (): boolean =>
  typeof navigator.share === "function";
export const isCancelledShareError = (e: unknown): boolean =>
  e instanceof Error &&
  (e.name === "AbortError" || /cancel|abort|dismiss/i.test(e.message));
const toFile = ({ bytes, fileName, type }: ExportedFile) =>
  new File(
    [typeof bytes === "string" ? bytes : new Uint8Array(bytes)],
    fileName,
    { type },
  );
const shareNative = async (file: File, title: string, errMsg: string) => {
  const data: ShareData = { files: [file], title };
  if (
    typeof navigator.share !== "function" ||
    (typeof navigator.canShare === "function" && !navigator.canShare(data))
  )
    throw new Error(errMsg);
  await navigator.share(data);
};
export const saveFile = async (file: ExportedFile): Promise<void> =>
  downloadFileInBrowser(toFile(file), file.fileName);
export const shareFile = (file: ExportedFile): Promise<void> =>
  shareNative(toFile(file), file.title, "share-unavailable");
export const clearLocalFileCopies = async (): Promise<void> => {};
export const pickSources: ReadonlyArray<P.PickSource> = ["files"];
export const pickFiles = async ({
  multiple,
  accept,
}: P.PickOptions): Promise<P.PickResult> => ({
  _tag: "Picked",
  files: (
    await pickBrowserFiles({
      accept: accept === "images" ? "image/*" : "image/*,application/pdf,.pdf",
      multiple,
    })
  ).map(P.stageBrowserFile),
});
export const releaseStagedFile = (file: P.StagedFile): void => {
  if (file.previewUri !== null) URL.revokeObjectURL(file.previewUri);
};
export const shareSpdPaymentQrJpeg = async (
  spdPayload: string,
): Promise<void> => {
  if (typeof navigator.share !== "function")
    throw new Error("spd-share-unavailable");
  const QRCode = await import("qrcode");
  const canvas = document.createElement("canvas");
  await QRCode.toCanvas(canvas, spdPayload, {
    color: { dark: "#000000", light: "#ffffff" },
    errorCorrectionLevel: "M",
    margin: 2,
    width: 1024,
  });
  const blob = await new Promise<Blob | null>((r) =>
    canvas.toBlob(r, P.SPD_QR_JPEG_MIME_TYPE, 0.95),
  );
  if (!blob) throw new Error("spd-qr-share-failed");
  await shareNative(
    new File([blob], P.SPD_QR_JPEG_FILENAME, { type: P.SPD_QR_JPEG_MIME_TYPE }),
    P.SPD_SHARE_TITLE,
    "spd-share-unavailable",
  );
};
export const openSpdPaymentInBank = async (
  spdPayload: string,
): Promise<void> => {
  const payment = parseBankPayment(spdPayload);
  if (payment.format === "payme") {
    if (!window.open(payment.payload, "_blank", "noopener,noreferrer"))
      window.location.assign(payment.payload);
    return;
  }
  if (payment.format !== "spd") return shareSpdPaymentQrJpeg(payment.payload);
  if (/Android/i.test(navigator.userAgent)) {
    if (!navigator.serviceWorker)
      throw new Error("spd-service-worker-unavailable");
    await navigator.serviceWorker.ready;
    const url = new URL("/platba.spayd", window.location.href);
    url.search = new URLSearchParams({ data: payment.payload }).toString();
    return window.location.assign(url.toString());
  }
  await shareNative(
    new File([payment.payload], P.SPAYD_FILENAME, { type: P.SPAYD_MIME_TYPE }),
    P.SPD_SHARE_TITLE,
    "spd-share-unavailable",
  );
};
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
const blobOf = (file: P.StagedFile): Blob => {
  if (file.blob === null) throw new Error("image-load-failed");
  return file.blob;
};
const canvas2d = (errMsg: string) => {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(errMsg);
  return { canvas, ctx };
};
export const decodeStagedImage = async (
  file: P.StagedFile,
): Promise<DecodedImage> => {
  const img = await loadImage(blobOf(file));
  const [width, height] = [
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
  ];
  if (!width || !height) throw new Error("chat-image-invalid");
  const { canvas, ctx } = canvas2d("chat-image-canvas-unavailable");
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
  file: P.StagedFile,
  _size: { readonly width: number; readonly height: number },
  crop?: P.AvatarCrop,
): Promise<string> => {
  const blob = blobOf(file);
  if (!blob.type.startsWith("image/")) throw new Error("Unsupported file");
  const img = await loadImage(blob);
  const [sw, sh] = [
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
  ];
  if (!sw || !sh) throw new Error("Invalid image");
  const { sx, sy, side } = P.squareAvatarCrop(sw, sh, crop);
  const { canvas, ctx } = canvas2d("Canvas not available");
  canvas.width = P.AVATAR_SIZE_PX;
  canvas.height = P.AVATAR_SIZE_PX;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    img,
    sx,
    sy,
    side,
    side,
    0,
    0,
    P.AVATAR_SIZE_PX,
    P.AVATAR_SIZE_PX,
  );
  return canvas.toDataURL("image/jpeg", 0.85);
};

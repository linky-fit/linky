import { pickFiles } from "../platform/fileTransfer.web";
import type { PickedScanImage } from "./pickScanImage";

export type { PickedScanImage };

interface BarcodeDetectorInstance {
  detect(
    source: CanvasImageSource,
  ): Promise<readonly { readonly rawValue?: string }[]>;
}
type BarcodeDetectorCtor = new (options: {
  formats: string[];
}) => BarcodeDetectorInstance;
const isCtor = (v: unknown): v is BarcodeDetectorCtor =>
  typeof v === "function";

export type QrDecoder = (
  source: CanvasImageSource,
  width: number,
  height: number,
) => Promise<string | null>;

export const createQrDecoder = async (
  maxSide = Number.POSITIVE_INFINITY,
): Promise<QrDecoder> => {
  const Detector: unknown = Reflect.get(globalThis, "BarcodeDetector");
  if (isCtor(Detector)) {
    const detector = new Detector({ formats: ["qr_code"] });
    return async (source) =>
      ((await detector.detect(source))[0]?.rawValue ?? "").trim() || null;
  }
  const jsQr = (await import("jsqr")).default;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async (source, width, height) => {
    if (ctx === null || width <= 0 || height <= 0) return null;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(source, 0, 0, w, h);
    return (
      (jsQr(ctx.getImageData(0, 0, w, h).data, w, h)?.data ?? "").trim() || null
    );
  };
};

export const pickScanImage = async (): Promise<PickedScanImage> => {
  const [file] = await pickFiles({ accept: "image/*" });
  if (file === undefined) return { _tag: "Cancelled" };
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image-load-failed"));
      el.src = url;
    });
    const text = await (
      await createQrDecoder()
    )(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    return text ? { _tag: "Code", text } : { _tag: "Unreadable" };
  } catch {
    return { _tag: "Unreadable" };
  } finally {
    URL.revokeObjectURL(url);
  }
};

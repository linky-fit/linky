interface DetectedBarcode {
  readonly rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect(source: CanvasImageSource): Promise<readonly DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => BarcodeDetectorInstance;

const isConstructor = (value: unknown): value is BarcodeDetectorConstructor =>
  typeof value === "function";

/** Reads the first QR code in a picture, or null when it holds none. */
export type QrDecoder = (
  source: CanvasImageSource,
  width: number,
  height: number,
) => Promise<string | null>;

/**
 * The browser's barcode detector where it has one, jsQR otherwise, as in the
 * Vite app; jsQR reads a picture scaled down to `maxSide`, as the Vite app
 * reads camera frames at 640 and picked images whole.
 */
export const createQrDecoder = async (
  maxSide = Number.POSITIVE_INFINITY,
): Promise<QrDecoder> => {
  const Detector: unknown = Reflect.get(globalThis, "BarcodeDetector");
  if (isConstructor(Detector)) {
    const detector = new Detector({ formats: ["qr_code"] });
    return async (source) =>
      ((await detector.detect(source))[0]?.rawValue ?? "").trim() || null;
  }
  const jsQr = (await import("jsqr")).default;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return async (source, width, height) => {
    if (context === null || width <= 0 || height <= 0) return null;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const decodeWidth = Math.round(width * scale);
    const decodeHeight = Math.round(height * scale);
    if (canvas.width !== decodeWidth || canvas.height !== decodeHeight) {
      canvas.width = decodeWidth;
      canvas.height = decodeHeight;
    }
    context.drawImage(source, 0, 0, decodeWidth, decodeHeight);
    const pixels = context.getImageData(0, 0, decodeWidth, decodeHeight);
    return (
      (jsQr(pixels.data, decodeWidth, decodeHeight)?.data ?? "").trim() || null
    );
  };
};

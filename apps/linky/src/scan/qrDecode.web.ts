interface DetectedBarcode {
  readonly rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect(source: CanvasImageSource): Promise<readonly DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<readonly string[]>;
}

const isConstructor = (value: unknown): value is BarcodeDetectorConstructor =>
  typeof value === "function";

/** Reads the first QR code in a picture, or null when it holds none. */
export type QrDecoder = (
  source: CanvasImageSource,
  width: number,
  height: number,
) => Promise<string | null>;

const createJsQrDecoder = async (maxSide: number): Promise<QrDecoder> => {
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

const createNativeDetector =
  async (): Promise<BarcodeDetectorInstance | null> => {
    const Detector: unknown = Reflect.get(globalThis, "BarcodeDetector");
    if (!isConstructor(Detector)) return null;
    try {
      if (typeof Detector.getSupportedFormats === "function") {
        const formats = await Detector.getSupportedFormats();
        if (!formats.includes("qr_code")) return null;
      }
      return new Detector({ formats: ["qr_code"] });
    } catch {
      return null;
    }
  };

/**
 * The browser's barcode detector where it works, falling back to jsQR when
 * unavailable or when runtime detection fails (such as Android WebView without
 * Google Play Services). jsQR reads a picture scaled down to `maxSide`, as the
 * Vite app reads camera frames at 640 and picked images whole.
 */
export const createQrDecoder = async (
  maxSide = Number.POSITIVE_INFINITY,
): Promise<QrDecoder> => {
  let detector = await createNativeDetector();
  if (detector === null) return createJsQrDecoder(maxSide);
  let fallback: Promise<QrDecoder> | null = null;
  const getFallback = () => (fallback ??= createJsQrDecoder(maxSide));
  return async (source, width, height) => {
    if (detector !== null) {
      try {
        return (
          ((await detector.detect(source))[0]?.rawValue ?? "").trim() || null
        );
      } catch {
        // Android WebView exposes BarcodeDetector even without Google Play Services and rejects at detect().
        detector = null;
      }
    }
    return (await getFallback())(source, width, height);
  };
};

// @vitest-environment jsdom
import QRCode from "qrcode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQrDecoder } from "./qrDecode.web";

const PAYLOAD = "lightning:lnbc1testpayload";

const renderQrPixels = (text: string) => {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const quiet = 4;
  const scale = 4;
  const modules = qr.modules.size;
  const side = (modules + quiet * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (!qr.modules.get(row, col)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const y = (row + quiet) * scale + dy;
          const x = (col + quiet) * scale + dx;
          const offset = (y * side + x) * 4;
          data[offset] = 0;
          data[offset + 1] = 0;
          data[offset + 2] = 0;
        }
      }
    }
  }
  return { data, width: side, height: side };
};

const originalGetContextDescriptor = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  "getContext",
);

const stubCanvasWith = (pixels: ReturnType<typeof renderQrPixels>) => {
  const drawImage = vi.fn();
  const getImageData = vi.fn(() => pixels);
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: () => ({ drawImage, getImageData }),
  });
  return { drawImage, getImageData };
};

const restoreCanvasGetContext = () => {
  if (originalGetContextDescriptor) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      "getContext",
      originalGetContextDescriptor,
    );
  }
};

const setBarcodeDetector = (value: unknown) => {
  if (value === undefined) {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    return;
  }
  Object.defineProperty(globalThis, "BarcodeDetector", {
    configurable: true,
    writable: true,
    value,
  });
};

afterEach(() => {
  setBarcodeDetector(undefined);
  restoreCanvasGetContext();
  vi.restoreAllMocks();
});

describe("createQrDecoder", () => {
  it("uses BarcodeDetector when it succeeds", async () => {
    const detect = vi.fn(async () => [{ rawValue: `  ${PAYLOAD}  ` }]);
    class WorkingDetector {
      static getSupportedFormats = async () => ["qr_code"];
      detect = detect;
    }
    setBarcodeDetector(WorkingDetector);
    const canvas = stubCanvasWith(renderQrPixels(PAYLOAD));

    const decode = await createQrDecoder();
    const source = new Image();

    await expect(decode(source, 100, 100)).resolves.toBe(PAYLOAD);
    expect(detect).toHaveBeenCalledExactlyOnceWith(source);
    expect(canvas.drawImage).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    [
      "getSupportedFormats excludes qr_code",
      class UnsupportedFormatsDetector {
        static getSupportedFormats = async () => ["ean_13"];
        detect = vi.fn(async () => []);
      },
    ],
    [
      "getSupportedFormats rejects",
      class RejectingFormatsDetector {
        static getSupportedFormats = async () => {
          throw new Error("unsupported");
        };
        detect = vi.fn(async () => []);
      },
    ],
    [
      "constructor throws",
      class ThrowingConstructorDetector {
        constructor() {
          throw new Error("not supported");
        }
        detect = vi.fn(async () => []);
      },
    ],
  ])(
    "falls back to jsQR when BarcodeDetector is unavailable (%s)",
    async (_, detector) => {
      const pixels = renderQrPixels(PAYLOAD);
      stubCanvasWith(pixels);
      setBarcodeDetector(detector);

      const decode = await createQrDecoder();
      const source = new Image();

      await expect(decode(source, pixels.width, pixels.height)).resolves.toBe(
        PAYLOAD,
      );
    },
  );

  it("falls back to jsQR and stops calling BarcodeDetector after detect() rejects", async () => {
    const pixels = renderQrPixels(PAYLOAD);
    stubCanvasWith(pixels);
    const detect = vi.fn(async () => {
      throw new DOMException(
        "Barcode detection service unavailable.",
        "NotSupportedError",
      );
    });
    class FailingDetectDetector {
      static getSupportedFormats = async () => ["qr_code"];
      detect = detect;
    }
    setBarcodeDetector(FailingDetectDetector);

    const decode = await createQrDecoder();
    const source = new Image();

    await expect(decode(source, pixels.width, pixels.height)).resolves.toBe(
      PAYLOAD,
    );
    await expect(decode(source, pixels.width, pixels.height)).resolves.toBe(
      PAYLOAD,
    );
    expect(detect).toHaveBeenCalledTimes(1);
  });
});

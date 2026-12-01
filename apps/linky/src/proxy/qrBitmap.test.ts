import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { qrBitmap } from "./qrBitmap";

const SPAYD = "SPD*1.0*ACC:CZ5855000000001265098001*AM:250.00*CC:CZK";

describe("the bank payment QR bitmap", () => {
  it("draws the QR code's modules black on white inside the margin, as the canvas does", () => {
    const width = 116;
    const bmp = qrBitmap(SPAYD, { width, margin: 2 });
    const { size, data } = QRCode.create(SPAYD, {
      errorCorrectionLevel: "M",
    }).modules;
    const view = new DataView(bmp.buffer);
    const offset = view.getUint32(10, true);
    const rowBytes = Math.ceil(width / 4) * 4;
    expect(String.fromCharCode(bmp[0]!, bmp[1]!)).toBe("BM");
    expect(view.getUint32(2, true)).toBe(bmp.byteLength);
    expect(view.getInt32(18, true)).toBe(width);
    expect(view.getInt32(22, true)).toBe(-width);
    expect(view.getUint16(28, true)).toBe(8);

    const scale = width / (size + 4);
    const pixel = (x: number, y: number) => bmp[offset + y * rowBytes + x];
    expect(pixel(0, 0)).toBe(0);
    for (const [row, column] of [
      [0, 0],
      [3, 3],
      [size - 1, 0],
      [Math.floor(size / 2), Math.floor(size / 2)],
    ] as const) {
      const x = Math.floor((column + 2.5) * scale);
      const y = Math.floor((row + 2.5) * scale);
      expect(pixel(x, y)).toBe(data[row * size + column]);
    }
  });
});

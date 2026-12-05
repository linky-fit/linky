import QRCode from "qrcode";

/**
 * The bank payment's QR code as an uncompressed 8-bit BMP, black on white,
 * `width` pixels square with a `margin` of modules, sampled as the qrcode
 * library draws it on the Vite app's canvas; the phone's image tools turn
 * it into the JPEG the Vite app shares.
 */
export const qrBitmap = (
  payload: string,
  { width, margin }: { readonly width: number; readonly margin: number },
): Uint8Array => {
  const { size, data } = QRCode.create(payload, {
    errorCorrectionLevel: "M",
  }).modules;
  const scale = width / (size + margin * 2);
  const inset = margin * scale;
  const rowBytes = Math.ceil(width / 4) * 4;
  const paletteBytes = 2 * 4;
  const pixelsOffset = 14 + 40 + paletteBytes;
  const fileSize = pixelsOffset + rowBytes * width;
  const bmp = new Uint8Array(fileSize);
  const view = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  view.setUint32(2, fileSize, true);
  view.setUint32(10, pixelsOffset, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  // A negative height stores the rows top down.
  view.setInt32(22, -width, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 8, true);
  view.setUint32(46, 2, true);
  // Palette: index 0 white, index 1 black.
  bmp.set([0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00], 54);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const inside =
        x >= inset && y >= inset && x < width - inset && y < width - inset;
      const dark =
        inside &&
        data[
          Math.floor((y - inset) / scale) * size +
            Math.floor((x - inset) / scale)
        ] === 1;
      if (dark) bmp[pixelsOffset + y * rowBytes + x] = 1;
    }
  }
  return bmp;
};

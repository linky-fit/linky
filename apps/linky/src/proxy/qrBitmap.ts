import QRCode from "qrcode";

/** Uncompressed 8-bit black-on-white BMP of `payload` matching the canvas QR margins. */
export const qrBitmap = (
  payload: string,
  { width: w, margin }: { readonly width: number; readonly margin: number },
): Uint8Array => {
  const { size, data } = QRCode.create(payload, {
    errorCorrectionLevel: "M",
  }).modules;
  const scale = w / (size + margin * 2);
  const inset = margin * scale;
  const row = Math.ceil(w / 4) * 4;
  // 14-byte file header + 40-byte DIB header + 8-byte 2-color palette.
  const off = 62;
  const fileSize = off + row * w;
  const bmp = new Uint8Array(fileSize);
  const v = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  v.setUint32(2, fileSize, true);
  v.setUint32(10, off, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, -w, true); // negative height stores rows top down
  v.setUint16(26, 1, true);
  v.setUint16(28, 8, true);
  v.setUint32(46, 2, true);
  bmp.set([0xff, 0xff, 0xff, 0, 0, 0, 0, 0], 54);
  for (let y = 0; y < w; y++) {
    if (y < inset || y >= w - inset) continue;
    const gy = Math.floor((y - inset) / scale) * size;
    for (let x = 0; x < w; x++) {
      if (
        x >= inset &&
        x < w - inset &&
        data[gy + Math.floor((x - inset) / scale)] === 1
      )
        bmp[off + y * row + x] = 1;
    }
  }
  return bmp;
};

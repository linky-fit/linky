import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import type { LocalNostrMessage } from "@linky-fit/linky-core/utils";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import QRCode from "qrcode";
type Pub = (m: LocalNostrMessage, s: "settled") => Promise<boolean>;
const keyOf = (id: string) => `linky.proxyPaymentDebited.${id}`;
const idOf = (m: LocalNostrMessage) =>
  decodeBankPaymentOffer(m.content)?.offerId ?? null;
export const makeOfferSettlement = (kv: KeyValuePort) => {
  const busy = new Set<string>();
  return {
    recordingDebit:
      (pub: Pub): Pub =>
      (m, s) => {
        const id = idOf(m);
        if (id !== null) kv.trySetItem(keyOf(id), "1");
        return pub(m, s);
      },
    settle: async (
      m: LocalNostrMessage,
      pay: (m: LocalNostrMessage) => Promise<void>,
      pub: Pub,
    ) => {
      const id = idOf(m);
      if (id === null || busy.has(id)) return;
      busy.add(id);
      try {
        await (kv.getItem(keyOf(id)) === null ? pay(m) : pub(m, "settled"));
      } finally {
        busy.delete(id);
      }
    },
  };
};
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
  const off = 62;
  const fileSize = off + row * w;
  const bmp = new Uint8Array(fileSize);
  const v = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  for (const [pos, val] of [
    [2, fileSize],
    [10, off],
    [14, 40],
    [46, 2],
  ] as const)
    v.setUint32(pos, val, true);
  v.setInt32(18, w, true);
  v.setInt32(22, -w, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 8, true);
  bmp.set([0xff, 0xff, 0xff, 0, 0, 0, 0, 0], 54);
  for (let y = 0; y < w; y++) {
    if (y < inset || y >= w - inset) continue;
    const gy = Math.floor((y - inset) / scale) * size;
    for (let x = 0; x < w; x++)
      if (
        x >= inset &&
        x < w - inset &&
        data[gy + Math.floor((x - inset) / scale)] === 1
      )
        bmp[off + y * row + x] = 1;
  }
  return bmp;
};

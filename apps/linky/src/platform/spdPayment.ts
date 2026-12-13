import { parseBankPayment } from "@linky-fit/proxy-payment";
import {
  SPAYD_FILENAME,
  SPAYD_MIME_TYPE,
  SPD_QR_JPEG_FILENAME,
  SPD_QR_JPEG_MIME_TYPE,
  SPD_SHARE_TITLE,
} from "./spdFiles";

const share = async (file: File) => {
  const data: ShareData = { files: [file], title: SPD_SHARE_TITLE };
  if (
    typeof navigator.share !== "function" ||
    (typeof navigator.canShare === "function" && !navigator.canShare(data))
  )
    throw new Error("spd-share-unavailable");
  await navigator.share(data);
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
    canvas.toBlob(r, SPD_QR_JPEG_MIME_TYPE, 0.95),
  );
  if (!blob) throw new Error("spd-qr-share-failed");
  await share(
    new File([blob], SPD_QR_JPEG_FILENAME, { type: SPD_QR_JPEG_MIME_TYPE }),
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
  await share(
    new File([payment.payload], SPAYD_FILENAME, { type: SPAYD_MIME_TYPE }),
  );
};

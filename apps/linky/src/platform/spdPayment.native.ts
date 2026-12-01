import { parseBankPayment } from "@linky-fit/proxy-payment";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Linking, Platform } from "react-native";
import { qrBitmap } from "../proxy/qrBitmap";
import { saveFile } from "./fileExport";
import { EXPORT_DIRECTORY } from "./localFiles.native";
import {
  SPAYD_FILENAME,
  SPAYD_MIME_TYPE,
  SPD_QR_JPEG_FILENAME,
  SPD_QR_JPEG_MIME_TYPE,
  SPD_SHARE_TITLE,
} from "./spdFiles";

/** Hands the payment's QR code as a 1024 px JPEG to the share sheet, as the Vite app shares it. */
export const shareSpdPaymentQrJpeg = async (
  spdPayload: string,
): Promise<void> => {
  const bitmap = new File(Paths.cache, "ImageManipulator", "platba.bmp");
  try {
    new Directory(Paths.cache, "ImageManipulator").create({
      intermediates: true,
      idempotent: true,
    });
    bitmap.create({ overwrite: true });
    await bitmap.write(qrBitmap(spdPayload, { width: 1024, margin: 2 }));
    const context = ImageManipulator.manipulate(bitmap.uri);
    const image = await context.renderAsync();
    const saved = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.95,
    });
    image.release();
    context.release();
    const jpeg = new File(saved.uri);
    const bytes = await jpeg.bytes();
    jpeg.delete();
    await saveFile({
      bytes,
      fileName: SPD_QR_JPEG_FILENAME,
      type: SPD_QR_JPEG_MIME_TYPE,
      title: SPD_SHARE_TITLE,
    });
  } catch {
    throw new Error("spd-qr-share-failed");
  } finally {
    if (bitmap.exists) bitmap.delete();
  }
};

/**
 * Opens a bank payment in a bank app: a payme link directly, a Czech SPD
 * code as a `.spayd` file (Android asks which app opens it, iOS offers the
 * share sheet), any other code as the QR JPEG.
 */
export const openSpdPaymentInBank = async (
  spdPayload: string,
): Promise<void> => {
  const payment = parseBankPayment(spdPayload);
  if (payment.format === "payme") {
    await Linking.openURL(payment.payload);
    return;
  }
  if (payment.format !== "spd") {
    await shareSpdPaymentQrJpeg(payment.payload);
    return;
  }
  if (Platform.OS === "android") {
    const directory = new Directory(Paths.cache, EXPORT_DIRECTORY);
    if (directory.exists) directory.delete();
    directory.create({ intermediates: true });
    const file = new File(directory, SPAYD_FILENAME);
    file.create();
    await file.write(payment.payload);
    if (!(await file.canPreview({ mimeType: SPAYD_MIME_TYPE })))
      throw new Error("spd-share-unavailable");
    await file.preview({ mimeType: SPAYD_MIME_TYPE, title: SPD_SHARE_TITLE });
    return;
  }
  await saveFile({
    bytes: payment.payload,
    fileName: SPAYD_FILENAME,
    type: SPAYD_MIME_TYPE,
    title: SPD_SHARE_TITLE,
  });
};

import { parseBankPayment } from "@linky-fit/proxy-payment";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Linking } from "react-native";
import { qrBitmap } from "../proxy/qrBitmap";
import { saveFile } from "./fileExport";
import { openSpaydFile } from "./openSpaydFile";
import {
  SPD_QR_JPEG_FILENAME,
  SPD_QR_JPEG_MIME_TYPE,
  SPD_SHARE_TITLE,
} from "./spdFiles";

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
    const ctx = ImageManipulator.manipulate(bitmap.uri);
    const img = await ctx.renderAsync();
    const saved = await img.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.95,
    });
    img.release();
    ctx.release();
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

export const openSpdPaymentInBank = async (
  spdPayload: string,
): Promise<void> => {
  const payment = parseBankPayment(spdPayload);
  if (payment.format === "payme")
    return void (await Linking.openURL(payment.payload));
  if (payment.format !== "spd") return shareSpdPaymentQrJpeg(payment.payload);
  await openSpaydFile(payment.payload);
};

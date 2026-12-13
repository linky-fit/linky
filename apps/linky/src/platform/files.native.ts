import type { DecodedImage, EncodedJpeg } from "@linky-fit/linky-core/lib/chat";
import type { FileExport } from "@linky-fit/linky-core/react/settings";
import { parseBankPayment } from "@linky-fit/proxy-payment";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import {
  ImageManipulator,
  type ImageManipulatorContext,
  SaveFormat,
} from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { Linking, Platform } from "react-native";
import { qrBitmap } from "../proxy/helpers";
import type { ExportedFile } from "./files";
import { openSpaydFile } from "./openSpaydFile";
import * as P from "./platformShared";
export const { stageBrowserFile } = P;
const EXPORT_DIR = "linky-exports";
const COPY_DIRS = [
  "ImagePicker",
  "DocumentPicker",
  "ImageManipulator",
  "Camera",
  "expo-sharing-tmp",
  EXPORT_DIR,
];
export const clearLocalFileCopies = async (): Promise<void> => {
  for (const name of COPY_DIRS)
    P.tryOr(() => {
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    }, undefined);
};
export const canShareFiles = (): boolean => true;
export const isCancelledShareError = (e: unknown): boolean =>
  e instanceof Error && /cancel|abort|dismiss/i.test(e.message);
let handoffs = 0;
export const writeHandoffFile = async (
  fileName: string,
  bytes: Uint8Array | string,
): Promise<File> => {
  const dir = new Directory(
    Paths.cache,
    EXPORT_DIR,
    `${Date.now()}-${++handoffs}`,
  );
  dir.create({ intermediates: true });
  const file = new File(dir, fileName);
  file.create();
  await file.write(bytes);
  return file;
};
const handOver = async ({
  bytes,
  fileName,
  type,
  title,
}: ExportedFile): Promise<void> => {
  const file = await writeHandoffFile(fileName, bytes);
  try {
    await Sharing.shareAsync(file.uri, { mimeType: type, dialogTitle: title });
  } finally {
    if (Platform.OS === "ios") file.parentDirectory.delete();
  }
};
export const saveFile = handOver;
export const shareFile = handOver;
const readPicked = (uri: string): { readonly text: () => Promise<string> } => ({
  text: async () => {
    const copy = new File(uri);
    try {
      return await copy.text();
    } finally {
      if (copy.exists) copy.delete();
    }
  },
});
export const appDataFiles: {
  readonly save: (file: FileExport) => Promise<void>;
  readonly pickText: () => Promise<{
    readonly text: () => Promise<string>;
  } | null>;
} | null = {
  save: async ({ blob, fileName, title }) =>
    saveFile({
      bytes: await new Response(blob).text(),
      fileName,
      type: "text/plain",
      title,
    }),
  pickText: async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["text/plain", "application/json"],
      copyToCacheDirectory: true,
    });
    const asset = picked.canceled ? undefined : picked.assets[0];
    return asset === undefined ? null : readPicked(asset.uri);
  },
};
export const pickSources: ReadonlyArray<P.PickSource> = [
  "library",
  "camera",
  "files",
];
const staged = (
  uri: string,
  name: string | null | undefined,
  type: string,
  size: number | null | undefined,
): P.StagedFile => ({
  id: P.nextStagedFileId(),
  name:
    name?.trim() ||
    `linky.${type === "application/pdf" ? "pdf" : (type.split("/")[1] ?? "jpg")}`,
  type,
  size: size ?? new File(uri).size ?? 0,
  arrayBuffer: () => new File(uri).arrayBuffer(),
  previewUri: type.startsWith("image/") ? uri : null,
  blob: null,
  uri,
});
const fromImages = (r: ImagePicker.ImagePickerResult): P.PickResult => ({
  _tag: "Picked",
  files: r.canceled
    ? []
    : r.assets.map((a) =>
        staged(a.uri, a.fileName, a.mimeType ?? "image/jpeg", a.fileSize),
      ),
});
export const pickFiles = async ({
  source,
  multiple,
  accept,
}: P.PickOptions): Promise<P.PickResult> => {
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    exif: false,
  };
  if (source === "library")
    return fromImages(
      await ImagePicker.launchImageLibraryAsync({
        ...opts,
        allowsMultipleSelection: multiple,
      }),
    );
  if (source === "camera") {
    const cur = await ImagePicker.getCameraPermissionsAsync();
    const ok =
      cur.granted ||
      (cur.canAskAgain &&
        (await ImagePicker.requestCameraPermissionsAsync()).granted);
    return ok
      ? fromImages(await ImagePicker.launchCameraAsync(opts))
      : { _tag: "CameraDenied" };
  }
  const docs = await DocumentPicker.getDocumentAsync({
    type: accept === "images" ? ["image/*"] : ["image/*", "application/pdf"],
    multiple,
    copyToCacheDirectory: true,
  });
  return {
    _tag: "Picked",
    files: docs.canceled
      ? []
      : docs.assets.map((a) => staged(a.uri, a.name, a.mimeType ?? "", a.size)),
  };
};
export const releaseStagedFile = (file: P.StagedFile): void => {
  if (file.uri)
    P.tryOr(() => {
      const f = new File(file.uri!);
      if (f.exists) f.delete();
    }, undefined);
};
const renderJpeg = async (
  ctx: ImageManipulatorContext,
  compress: number,
  base64 = false,
) => {
  const image = await ctx.renderAsync();
  try {
    const saved = await image.saveAsync({
      format: SaveFormat.JPEG,
      compress,
      base64,
    });
    const written = new File(saved.uri);
    try {
      return {
        bytes: await written.bytes(),
        ...(saved.base64 ? { base64: saved.base64 } : {}),
      };
    } finally {
      if (written.exists) written.delete();
    }
  } finally {
    image.release();
    ctx.release();
  }
};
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
    const { bytes } = await renderJpeg(
      ImageManipulator.manipulate(bitmap.uri),
      0.95,
    );
    await saveFile({
      bytes,
      fileName: P.SPD_QR_JPEG_FILENAME,
      type: P.SPD_QR_JPEG_MIME_TYPE,
      title: P.SPD_SHARE_TITLE,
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
const sourceOf = (file: P.StagedFile): string => {
  if (file.uri === null) throw new Error("image-load-failed");
  return file.uri;
};
export const decodeStagedImage = async (
  file: P.StagedFile,
): Promise<DecodedImage> => {
  const uri = sourceOf(file);
  const ctx = ImageManipulator.manipulate(uri);
  const decoded = await ctx.renderAsync().catch(() => {
    throw new Error("image-load-failed");
  });
  const { width, height } = decoded;
  decoded.release();
  ctx.release();
  if (!width || !height) throw new Error("chat-image-invalid");
  return {
    width,
    height,
    toJpeg: async (w, h, q): Promise<EncodedJpeg> => {
      const { bytes } = await renderJpeg(
        ImageManipulator.manipulate(uri).resize({ width: w, height: h }),
        q,
      );
      return { size: bytes.byteLength, bytes: async () => bytes };
    },
  };
};
export const squareAvatarDataUrl = async (
  file: P.StagedFile,
  { width, height }: { readonly width: number; readonly height: number },
  crop?: P.AvatarCrop,
): Promise<string> => {
  const { sx, sy, side } = P.squareAvatarCrop(width, height, crop);
  const { base64 } = await renderJpeg(
    ImageManipulator.manipulate(sourceOf(file))
      .crop({ originX: sx, originY: sy, width: side, height: side })
      .resize({ width: P.AVATAR_SIZE_PX, height: P.AVATAR_SIZE_PX }),
    0.85,
    true,
  );
  if (base64 === undefined) throw new Error("Image encode failed");
  return `data:image/jpeg;base64,${base64}`;
};

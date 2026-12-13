import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import {
  nextStagedFileId,
  stageBrowserFile,
  type PickOptions,
  type PickResult,
  type PickSource,
  type StagedFile,
} from "./stagedFile";

export { stageBrowserFile };
export const pickSources: ReadonlyArray<PickSource> = [
  "library",
  "camera",
  "files",
];

const staged = (
  uri: string,
  name: string | null | undefined,
  type: string,
  size: number | null | undefined,
): StagedFile => ({
  id: nextStagedFileId(),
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

const fromImages = (r: ImagePicker.ImagePickerResult): PickResult => ({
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
}: PickOptions): Promise<PickResult> => {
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

export const releaseStagedFile = (file: StagedFile): void => {
  if (!file.uri) return;
  try {
    const f = new File(file.uri);
    if (f.exists) f.delete();
  } catch {
    // ignore
  }
};

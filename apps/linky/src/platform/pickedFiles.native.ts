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

/** The sources a phone offers: the system photo picker, the camera and the files app. */
export const pickSources: ReadonlyArray<PickSource> = [
  "library",
  "camera",
  "files",
];

const extensionOf = (type: string): string =>
  type === "application/pdf" ? "pdf" : (type.split("/")[1] ?? "jpg");

export const staged = ({
  uri,
  name,
  type,
  size,
}: {
  readonly uri: string;
  readonly name: string | null | undefined;
  readonly type: string;
  readonly size: number | null | undefined;
}): StagedFile => ({
  id: nextStagedFileId(),
  name: name?.trim() || `linky.${extensionOf(type)}`,
  type,
  size: size ?? new File(uri).size ?? 0,
  arrayBuffer: () => new File(uri).arrayBuffer(),
  previewUri: type.startsWith("image/") ? uri : null,
  blob: null,
  uri,
});

const fromImages = (result: ImagePicker.ImagePickerResult): PickResult => ({
  _tag: "Picked",
  files: result.canceled
    ? []
    : result.assets.map((asset) =>
        staged({
          uri: asset.uri,
          name: asset.fileName,
          type: asset.mimeType ?? "image/jpeg",
          size: asset.fileSize,
        }),
      ),
});

/** Asks for the camera only now, when the user chose it; a denial leaves the other sources as they were. */
const cameraAllowed = async (): Promise<boolean> => {
  const current = await ImagePicker.getCameraPermissionsAsync();
  if (current.granted || !current.canAskAgain) return current.granted;
  return (await ImagePicker.requestCameraPermissionsAsync()).granted;
};

/**
 * Opens the picker the user chose. The photo library uses the system photo
 * picker, which needs no library permission; each picker leaves its copy in
 * the app's cache, which `releaseStagedFile` deletes.
 */
export const pickFiles = async ({
  source,
  multiple,
  accept,
}: PickOptions): Promise<PickResult> => {
  const imageOptions: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    exif: false,
  };
  if (source === "library")
    return fromImages(
      await ImagePicker.launchImageLibraryAsync({
        ...imageOptions,
        allowsMultipleSelection: multiple,
      }),
    );
  if (source === "camera") {
    if (!(await cameraAllowed())) return { _tag: "CameraDenied" };
    return fromImages(await ImagePicker.launchCameraAsync(imageOptions));
  }
  const documents = await DocumentPicker.getDocumentAsync({
    type: accept === "images" ? ["image/*"] : ["image/*", "application/pdf"],
    multiple,
    copyToCacheDirectory: true,
  });
  return {
    _tag: "Picked",
    files: documents.canceled
      ? []
      : documents.assets.map((asset) =>
          staged({
            uri: asset.uri,
            name: asset.name,
            type: asset.mimeType ?? "",
            size: asset.size,
          }),
        ),
  };
};

/** Deletes the picker's copy of a file once it was sent or removed. */
export const releaseStagedFile = (file: StagedFile): void => {
  if (file.uri === null) return;
  try {
    const copy = new File(file.uri);
    if (copy.exists) copy.delete();
  } catch {
    // A copy the OS already purged needs nothing more.
  }
};

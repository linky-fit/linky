import { Capacitor, registerPlugin } from "@capacitor/core";
import { Schema } from "effect";
import { reportAppLog } from "../devtools/inspector/appLog";
import { getUnknownErrorMessage } from "../utils/unknown";

interface PickFilesOptions {
  accept: string;
  multiple?: boolean;
}

const NativePickedFiles = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      uri: Schema.String,
      name: Schema.optional(Schema.String),
      type: Schema.optional(Schema.String),
    }),
  ),
});
type NativePickedFile = (typeof NativePickedFiles.Type)["files"][number];

interface FilePickerPlugin {
  pick(options: {
    accept: string[];
    multiple: boolean;
  }): Promise<typeof NativePickedFiles.Encoded>;
}

const NATIVE_PICKER = "LinkyFilePicker";
const LinkyFilePicker = registerPlugin<FilePickerPlugin>(NATIVE_PICKER);

const pickInputFiles = ({
  accept,
  multiple = false,
}: PickFilesOptions): Promise<File[]> =>
  new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    // Attached and rendered off-screen: some mobile browsers ignore click() on detached or hidden inputs.
    Object.assign(input.style, {
      position: "fixed",
      width: "1px",
      height: "1px",
      opacity: "0",
      pointerEvents: "none",
    });
    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () =>
      finish(Array.from(input.files ?? [])),
    );
    input.addEventListener("cancel", () => finish([]));
    document.body.append(input);
    input.click();
  });

/** Reads a picked content URI through Capacitor's local server into an in-memory file. */
const readNativeFile = async (picked: NativePickedFile): Promise<File> => {
  const response = await fetch(Capacitor.convertFileSrc(picked.uri));
  if (!response.ok) throw new Error(`picked file answered ${response.status}`);
  const blob = await response.blob();
  return new File([blob], picked.name ?? "file", {
    type: picked.type ?? blob.type,
  });
};

const pickNativeFiles = async ({
  accept,
  multiple = false,
}: PickFilesOptions): Promise<File[]> => {
  let picked: readonly NativePickedFile[];
  try {
    picked = Schema.decodeUnknownSync(NativePickedFiles)(
      await LinkyFilePicker.pick({ accept: accept.split(","), multiple }),
    ).files;
  } catch (error) {
    reportAppLog({
      tag: "files.pickFailed",
      summary: "The file picker failed",
      payload: { error: getUnknownErrorMessage(error, "unknown") },
    });
    return [];
  }
  const files: File[] = [];
  for (const file of picked) {
    try {
      files.push(await readNativeFile(file));
    } catch (error) {
      reportAppLog({
        tag: "files.pickedUnreadable",
        summary: "A picked file could not be read",
        payload: {
          type: file.type ?? null,
          error: getUnknownErrorMessage(error, "unknown"),
        },
      });
    }
  }
  return files;
};

/**
 * Opens the system file picker; resolves with the chosen files, or none when cancelled.
 *
 * The Android app picks natively, because its WebView refuses to read some
 * files picked through a file input, e.g. photos from the photo picker.
 */
export const pickFiles = (options: PickFilesOptions): Promise<File[]> =>
  Capacitor.isPluginAvailable(NATIVE_PICKER)
    ? pickNativeFiles(options)
    : pickInputFiles(options);

export const pickFile = async (accept: string): Promise<File | null> =>
  (await pickFiles({ accept }))[0] ?? null;

/** Lets a hook open the file picker of a mounted component. */
export interface FilePickerHandle {
  pick: () => void;
}

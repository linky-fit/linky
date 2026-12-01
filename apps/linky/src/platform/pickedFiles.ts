import { pickFiles as pickBrowserFiles } from "./fileTransfer.web";
import {
  stageBrowserFile,
  type PickOptions,
  type PickResult,
  type PickSource,
  type StagedFile,
} from "./stagedFile";

export { stageBrowserFile };

/** The browser's file input offers the library, the camera and files itself. */
export const pickSources: ReadonlyArray<PickSource> = ["files"];

export const pickFiles = async ({
  multiple,
  accept,
}: PickOptions): Promise<PickResult> => {
  const files = await pickBrowserFiles({
    accept: accept === "images" ? "image/*" : "image/*,application/pdf,.pdf",
    multiple,
  });
  return { _tag: "Picked", files: files.map(stageBrowserFile) };
};

export const releaseStagedFile = (file: StagedFile): void => {
  if (file.previewUri !== null) URL.revokeObjectURL(file.previewUri);
};

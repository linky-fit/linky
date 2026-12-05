import type { PickedFile } from "@linky-fit/linky-core/lib/privateImageUpload";

/** A file the user picked and has not sent yet, held only on this device. */
export interface StagedFile extends PickedFile {
  /** Unique for every pick, so a file picked twice is two attachments. */
  readonly id: string;
  /** What an image view loads for the picked image; null for a document. */
  readonly previewUri: string | null;
  /** The picked file in the browser, which the web's canvas decodes; null on phones. */
  readonly blob: Blob | null;
  /** The picker's local copy on phones, which the image tools read; null on the web. */
  readonly uri: string | null;
}

/** Where a picked file comes from; the web's file input offers its own choice. */
export type PickSource = "library" | "camera" | "files";

export type PickResult =
  | { readonly _tag: "Picked"; readonly files: readonly StagedFile[] }
  | { readonly _tag: "CameraDenied" };

export interface PickOptions {
  readonly source: PickSource;
  readonly multiple: boolean;
  /** Images only, as for a photo; or images and PDFs, as for an attachment. */
  readonly accept: "images" | "imagesAndPdf";
}

let picks = 0;
/** A fresh id for a picked file. */
export const nextStagedFileId = (): string => `staged-${Date.now()}-${++picks}`;

/** A browser file as an attachment, with an object URL for its preview when it is an image; pasted images come this way. */
export const stageBrowserFile = (file: File): StagedFile => ({
  id: nextStagedFileId(),
  name: file.name,
  type: file.type,
  size: file.size,
  arrayBuffer: () => file.arrayBuffer(),
  previewUri: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
  blob: file,
  uri: null,
});

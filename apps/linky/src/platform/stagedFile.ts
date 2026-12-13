import type { PickedFile } from "@linky-fit/linky-core/lib/privateImageUpload";

export interface StagedFile extends PickedFile {
  readonly id: string;
  readonly previewUri: string | null;
  readonly blob: Blob | null;
  readonly uri: string | null;
}

export type PickSource = "library" | "camera" | "files";
export type PickResult =
  | { readonly _tag: "Picked"; readonly files: readonly StagedFile[] }
  | { readonly _tag: "CameraDenied" };
export interface PickOptions {
  readonly source: PickSource;
  readonly multiple: boolean;
  readonly accept: "images" | "imagesAndPdf";
}

let picks = 0;
export const nextStagedFileId = (): string => `staged-${Date.now()}-${++picks}`;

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

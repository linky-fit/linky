import { pickFiles } from "@linky-fit/linky/platform/fileTransfer.web";

export { pickFiles };

export const pickFile = async (accept: string): Promise<File | null> =>
  (await pickFiles({ accept }))[0] ?? null;

/** Lets a hook open the file picker of a mounted component. */
export interface FilePickerHandle {
  pick: () => void;
}

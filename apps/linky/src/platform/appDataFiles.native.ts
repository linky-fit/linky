import type { FileExport } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { saveFile } from "./fileExport";

/** A backup picked for import, read once and its picker copy deleted. */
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

/** The export goes to the share sheet, as the Capacitor shell hands it over; an import comes from the files app. */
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

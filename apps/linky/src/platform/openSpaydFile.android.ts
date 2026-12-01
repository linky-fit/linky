import { getContentUriAsync } from "expo-file-system/legacy";
import { startActivityAsync } from "expo-intent-launcher";
import { writeHandoffFile } from "./fileExport.native";
import { SPAYD_FILENAME, SPAYD_MIME_TYPE } from "./spdFiles";

// Intent.FLAG_GRANT_READ_URI_PERMISSION: the read grant travels with the intent, so only the app that opens it may read the file.
const FLAG_GRANT_READ_URI_PERMISSION = 1;

/** Opens a Czech SPD payment in the bank app the user picks, from a file of its own. */
export const openSpaydFile = async (payload: string): Promise<void> => {
  const file = await writeHandoffFile(SPAYD_FILENAME, payload);
  const uri = await getContentUriAsync(file.uri);
  await startActivityAsync("android.intent.action.VIEW", {
    data: uri,
    type: SPAYD_MIME_TYPE,
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  }).catch(() => {
    throw new Error("spd-share-unavailable");
  });
};

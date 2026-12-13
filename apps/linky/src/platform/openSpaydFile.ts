import { saveFile } from "./files";
import {
  SPAYD_FILENAME,
  SPAYD_MIME_TYPE,
  SPD_SHARE_TITLE,
} from "./platformShared";
/** Hands a Czech SPD payment to a bank app: through the share sheet, where the platform opens no file directly. */
export const openSpaydFile = (payload: string): Promise<void> =>
  saveFile({
    bytes: payload,
    fileName: SPAYD_FILENAME,
    type: SPAYD_MIME_TYPE,
    title: SPD_SHARE_TITLE,
  });

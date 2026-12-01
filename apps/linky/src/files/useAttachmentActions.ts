import {
  isPrivatePdfPayload,
  type PrivateImageMessagePayload,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { canShareFiles, isCancelledShareError } from "../platform/fileExport";
import { saveAttachment, shareAttachment } from "./attachmentExport";
import { useDecryptedUri } from "./useDecryptedUri";

/**
 * Saving and sharing an attachment from a message's actions, once it is
 * decrypted; a share that fails saves instead, as in the Vite app.
 */
export const useAttachmentActions = (
  payload: PrivateImageMessagePayload,
  rumorId: string | null,
) => {
  const { t } = useTranslation();
  const decrypted = useDecryptedUri(payload);
  if (decrypted === null || !("uri" in decrypted)) return null;
  const pdf = isPrivatePdfPayload(payload);
  const exported = {
    dataUri: decrypted.uri,
    fileType: payload.fileType,
    fileName: payload.fileName,
    rumorId,
    title: pdf ? t("chatPdfMessage") : t("chatImageMessage"),
  };
  return {
    canShare: canShareFiles(),
    saveLabel: pdf ? t("chatPdfSave") : t("chatImageSave"),
    onSave: () => void saveAttachment(exported),
    onShare: () =>
      void shareAttachment(exported).catch((error: unknown) => {
        if (!isCancelledShareError(error)) void saveAttachment(exported);
      }),
  };
};

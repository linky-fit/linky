import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { AttachmentTray } from "@linky-fit/ui";
import type { StagedFile } from "../platform/stagedFile";
import { useMessageIdIn, type MessageIdSet } from "./conversationStores";
import {
  isPrivatePdfPayload,
  type PrivateImageMessagePayload,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import { PrivateFileBubble } from "../files/PrivateFileBubble";
import { PrivateImageBubble } from "../files/PrivateImageBubble";

/** A message's private image or file, which loads once the message was on screen. */
export function PrivateAttachment({
  payload,
  messageId,
  rumorId,
  shownIds,
}: {
  readonly payload: PrivateImageMessagePayload;
  readonly messageId: string;
  readonly rumorId: string | null;
  readonly shownIds: MessageIdSet;
}) {
  const shown = useMessageIdIn(shownIds, messageId);
  return isPrivatePdfPayload(payload) ? (
    <PrivateFileBubble payload={payload} rumorId={rumorId} shown={shown} />
  ) : (
    <PrivateImageBubble payload={payload} rumorId={rumorId} shown={shown} />
  );
}

export function StagedAttachments({
  files,
  add,
  remove,
  disabled,
}: {
  files: readonly StagedFile[];
  add: () => void;
  remove: (file: StagedFile) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <AttachmentTray
      accessibilityLabel={t("chatAttachments")}
      items={files.map((file) => ({
        id: file.id,
        name: file.name,
        previewUri: file.previewUri ?? undefined,
      }))}
      removeLabel={(item) => `${t("chatAttachmentRemove")}: ${item.name}`}
      onRemove={(id) => {
        const file = files.find((staged) => staged.id === id);
        if (file) remove(file);
      }}
      add={{ label: t("chatImageAttach"), onPress: add }}
      disabled={disabled}
    />
  );
}

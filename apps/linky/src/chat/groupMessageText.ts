import {
  textMessagePreview,
  type DescribeEntity,
} from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { privateImagePreviewText } from "@linky-fit/linky-core/lib/privateImageMessage";
import type { GroupText } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import type { Translate } from "@linky-fit/linky-core/i18n/index";

/** How a rename shows in the conversation, whatever text the message carries for clients that ignore subjects. */
export const groupRenameText = (name: string, author: string, t: Translate) =>
  t("groupRenamedBy")
    .replace("{author}", () => author)
    .replace("{name}", () => name);

export const groupMessageBody = (
  message: GroupText,
  t: Translate,
  describeEntity?: DescribeEntity,
) =>
  message.deleted
    ? t("chatMessageDeleted")
    : message.image
      ? privateImagePreviewText(t, message.image)
      : textMessagePreview(message.text, t, describeEntity);

/** A group message as the last line of its row in the contacts list. */
export const groupMessagePreview = (
  message: GroupText,
  author: string,
  t: Translate,
  describeEntity?: DescribeEntity,
) =>
  message.renamedTo !== null
    ? groupRenameText(message.renamedTo, author, t)
    : `${author}: ${groupMessageBody(message, t, describeEntity)}`;

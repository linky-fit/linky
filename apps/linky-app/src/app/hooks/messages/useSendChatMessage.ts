import {
  useSendChatMessage as useCoreSendChatMessage,
  type ChatPrivateImages,
} from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import type { ContactIdentityRowLike } from "@linky-fit/linky-core/types/appTypes";
import { appendPushDebugLog } from "@linky-fit/linky/platform/pushDebugLog.web";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { uploadPrivateImage } from "../../lib/browserPrivateImageUpload";

export type {
  ChatSendOutcome,
  ReplyContext,
} from "@linky-fit/linky-core/react/messages/useSendChatMessage";

const privateImages: ChatPrivateImages = {
  rejectionOf: getChatAttachmentRejection,
  upload: uploadPrivateImage,
};

const reportEnqueued = (enqueued: object) =>
  appendPushDebugLog("client", "chat send enqueued", enqueued);

type Params<
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
> = Omit<
  Parameters<typeof useCoreSendChatMessage<TRoute, TContact>>[0],
  "privateImages" | "reportEnqueued"
>;

/** `useSendChatMessage` with the web app's image upload and push debug log. */
export const useSendChatMessage = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
>(
  params: Params<TRoute, TContact>,
) =>
  useCoreSendChatMessage<TRoute, TContact>({
    ...params,
    privateImages,
    reportEnqueued,
  });

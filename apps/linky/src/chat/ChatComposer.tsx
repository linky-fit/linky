import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { useComposerText } from "./useComposerText";
import type { SharedListing } from "@linky-fit/linkstr";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  ComposerMenuItem,
  IconButton,
  MessageComposerFrame,
  MessageInput,
  ReplyPreview,
  Reveal,
  Row,
  Stack,
  type MessageInputHandle,
  type RevealProgress,
  useTourTarget,
} from "@linky-fit/ui";
import { useEffect, useState, type RefObject } from "react";
import { useListingPriceText } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import {
  MessageEntityPreview,
  type GetContactInfo,
  type GetMintIcon,
  type GetTokenInfo,
} from "./MessagePills";
import { useMentionPicker } from "./MentionPicker";
import { useComposerSunk } from "../navigation/composerDock";
import { StagedAttachments } from "./ChatAttachments";
import type { StagedFile } from "../platform/stagedFile";

const ENTITY_IN_DRAFT = /npub1|cashu/i;

export interface ChatComposerProps {
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  readonly sendBusy: boolean;
  readonly onSend: () => Promise<void>;
  readonly canSend: boolean;
  readonly replyContext: ReplyContext | null;
  readonly replyPreviewText: string;
  readonly onCancelReply: () => void;
  readonly editContext: EditChatContext | null;
  readonly onCancelEdit: () => void;
  /** Edits the user's last message the conversation lets them edit; undefined when there is none. */
  readonly onEditLast?: (() => void) | undefined;
  readonly ownNpub: string | null;
  /** The listing the next message carries, and attaching or dropping one. */
  readonly listing: {
    readonly attached: SharedListing | null;
    readonly attach: (shared: SharedListing) => void;
    readonly clear: () => void;
  };
  readonly payment: {
    readonly canPay: boolean;
    readonly canRequest: boolean;
    readonly canStartPay: boolean;
    readonly busy: boolean;
    readonly isFeedbackContact: boolean;
    readonly pay: () => void;
    readonly request: () => void;
  };
  /** The files staged for this conversation, adding more and removing one; `paste` takes images pasted on the web. */
  readonly attachments: {
    readonly files: ReadonlyArray<StagedFile>;
    readonly canAttach: boolean;
    readonly add: () => void;
    readonly remove: (file: StagedFile) => void;
    readonly paste: (files: File[]) => void;
  };
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
  /** Lets the conversation focus the composer synchronously inside reply/edit triggers so the keyboard rises with the reply preview. */
  readonly inputRef: RefObject<MessageInputHandle | null>;
  /** Optional UI-thread progress driving the header's opening reveal in sync with the keyboard. */
  readonly headerOpenProgress?: RevealProgress | undefined;
}

/**
 * The message being written: a plain text field, so a mention or a token
 * is its text, shown as pills in a line above the field; suggestions for
 * `@` mentions and `:` emoji shortcodes at the caret; the reply or edit in
 * progress; and paying or requesting while nothing is typed.
 */
export function ChatComposer({
  draft,
  setDraft,
  sendBusy,
  onSend,
  canSend,
  replyContext,
  replyPreviewText,
  onCancelReply,
  editContext,
  onCancelEdit,
  onEditLast,
  ownNpub,
  listing,
  payment,
  attachments,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
  inputRef,
  headerOpenProgress,
}: ChatComposerProps) {
  const requestTarget = useTourTarget("chat-request");
  const payTarget = useTourTarget("chat-pay");
  const inputTarget = useTourTarget("chat-input");
  const { t } = useTranslation();
  const { caret, setCaret, replace, emojiPicker } = useComposerText(
    draft,
    setDraft,
    inputRef,
  );
  const [menuOpen, setMenuOpen] = useState(false);

  const mentionPicker = useMentionPicker({
    draft,
    caret,
    replace,
    ownNpub,
    attachListing: editContext ? null : listing.attach,
    getNpubMessageContactInfo,
  });
  const listingPriceText = useListingPriceText();
  const attachedListing = editContext ? null : listing.attached;
  useEffect(() => {
    if (attachedListing) inputRef.current?.focus();
  }, [attachedListing, inputRef]);

  const hasDraft = Boolean(draft.trim());
  const stagedFiles = editContext ? [] : attachments.files;
  const actionsSunk = useComposerSunk();
  const hasMessage =
    hasDraft || attachedListing !== null || stagedFiles.length > 0;
  const showMenu = (hasDraft || stagedFiles.length > 0) && !editContext;
  if (menuOpen && !showMenu) setMenuOpen(false);
  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const showDonate =
    payment.isFeedbackContact && isFeatureEnabled("supportLinky");
  const payIcon = showDonate ? "HeartHandshake" : "HandCoins";
  const payLabel = showDonate ? t("donate") : t("pay");
  const payDisabled = payment.busy || !payment.canStartPay;
  const submit = () => {
    if (canSend) void onSend();
  };

  const header =
    replyContext ||
    editContext ||
    attachedListing ||
    stagedFiles.length > 0 ||
    emojiPicker ||
    mentionPicker ||
    ENTITY_IN_DRAFT.test(draft) ? (
      <>
        {replyContext ? (
          <ReplyPreview
            author={t("chatReplyingTo")}
            body={replyPreviewText || t("chatReplyUnavailable")}
            dismiss={{ label: t("close"), onPress: onCancelReply }}
          />
        ) : null}
        {editContext ? (
          <ReplyPreview
            author={t("chatEditing")}
            body={editContext.originalContent || t("chatEmpty")}
            dismiss={{ label: t("close"), onPress: onCancelEdit }}
          />
        ) : null}
        {attachedListing ? (
          <ReplyPreview
            author={attachedListing.listing.title}
            body={listingPriceText(attachedListing.listing)}
            dismiss={{ label: t("chatListingRemove"), onPress: listing.clear }}
          />
        ) : null}
        {stagedFiles.length > 0 ? (
          <StagedAttachments
            files={stagedFiles}
            add={attachments.add}
            remove={attachments.remove}
            disabled={sendBusy}
          />
        ) : null}
        {ENTITY_IN_DRAFT.test(draft) ? (
          <Stack testID="chat-draft-entities" paddingHorizontal="$sm">
            <MessageEntityPreview
              content={draft}
              direction={null}
              getCashuTokenMessageInfo={getCashuTokenMessageInfo}
              getMintIconUrl={getMintIconUrl}
              getNpubMessageContactInfo={getNpubMessageContactInfo}
            />
          </Stack>
        ) : null}
        {emojiPicker}
        {mentionPicker}
      </>
    ) : null;

  return (
    <Stack testID="chat-compose">
      <MessageComposerFrame
        header={header}
        headerOpenProgress={headerOpenProgress}
        actionsShown={!hasMessage}
        actionsSunk={actionsSunk}
        actions={
          payment.canPay ? (
            <>
              {payment.canRequest ? (
                <Button
                  variant="secondary"
                  icon="Request"
                  borderRadius="$pill"
                  $compact={{ flex: 1 }}
                  onPress={payment.request}
                  disabled={payment.busy}
                  testID="chat-request"
                  ref={requestTarget}
                >
                  {t("requestPayment")}
                </Button>
              ) : null}
              <Button
                icon={payIcon}
                borderRadius="$pill"
                $compact={{ flex: 1 }}
                onPress={payment.pay}
                disabled={payDisabled}
                testID="chat-pay"
                ref={payTarget}
              >
                {payLabel}
              </Button>
            </>
          ) : null
        }
        menu={
          showMenu
            ? {
                label: t("chatMoreActions"),
                open: menuOpen,
                onOpenChange: setMenuOpen,
                items: (
                  <>
                    <ComposerMenuItem
                      icon="Images"
                      tone="info"
                      label={t("chatMenuAttach")}
                      onPress={pick(attachments.add)}
                      disabled={!attachments.canAttach}
                    />
                    {payment.canPay && payment.canRequest ? (
                      <ComposerMenuItem
                        icon="Request"
                        tone="neutral"
                        label={t("requestPayment")}
                        onPress={pick(payment.request)}
                        disabled={payment.busy}
                      />
                    ) : null}
                    {payment.canPay ? (
                      <ComposerMenuItem
                        icon={payIcon}
                        label={payLabel}
                        onPress={pick(payment.pay)}
                        disabled={payDisabled}
                      />
                    ) : null}
                  </>
                ),
              }
            : undefined
        }
      >
        <Stack ref={inputTarget}>
          <MessageInput
            ref={inputRef}
            testID="chat-input"
            value={draft}
            onChangeText={setDraft}
            onCaretChange={setCaret}
            onSubmit={submit}
            onEditLast={editContext ? undefined : onEditLast}
            onEscape={
              editContext
                ? onCancelEdit
                : replyContext
                  ? onCancelReply
                  : undefined
            }
            onPasteImages={
              attachments.canAttach ? attachments.paste : undefined
            }
            placeholder={t("chatPlaceholder")}
            trailing={
              // The send button slides in as the attach button slides out, keeping the slot's width.
              <Row gap="$none">
                <Reveal shown={hasMessage} axis="x">
                  <IconButton
                    icon="Send"
                    variant="primary"
                    size="sm"
                    fullTouchTarget
                    testID="chat-send"
                    accessibilityLabel={
                      editContext ? t("chatSaveAction") : t("send")
                    }
                    loading={sendBusy}
                    onPress={submit}
                    disabled={!canSend}
                  />
                </Reveal>
                <Reveal shown={!hasMessage} axis="x">
                  <IconButton
                    icon="Images"
                    variant="secondary"
                    size="sm"
                    fullTouchTarget
                    accessibilityLabel={t("chatImageAttach")}
                    onPress={attachments.add}
                    disabled={!attachments.canAttach}
                  />
                </Reveal>
              </Row>
            }
          />
        </Stack>
      </MessageComposerFrame>
    </Stack>
  );
}

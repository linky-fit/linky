import { useAtomValue } from "@linky-fit/linkstr-react";
import { formatChatMessagePreviewText } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { isDeletedMessage } from "@linky-fit/linky-core/lib/deletedMessage";
import {
  applyEmojiShortcode,
  getEmojiShortcodeQuery,
  searchEmojis,
} from "@linky-fit/linky-core/lib/emojiSearch";
import {
  applyMessageMentionSuggestion,
  getListingMentionSuggestions,
  getMessageMentionQuery,
  getMessageMentionSuggestions,
  removeMessageMentionQuery,
  type MessageMentionListing,
  type MessageMentionSuggestion,
} from "@linky-fit/linky-core/lib/messageMentions";
import {
  useListingPriceText,
  useMentionListings,
} from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import {
  useMentionContacts,
  type ChatSelectedContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import {
  AttachmentTray,
  Avatar,
  Button,
  ComposerMenuItem,
  EmojiPicker,
  IconButton,
  ListRow,
  MessageComposerFrame,
  MessageInput,
  ReplyPreview,
  Reveal,
  Row,
  Stack,
  Text,
  useTourTarget,
  type MessageInputHandle,
} from "@linky-fit/ui";
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { usePickFiles } from "../files/usePickFiles";
import { useComposerSunk } from "../navigation/composerDock";
import { useKeyboardRevealSync } from "../navigation/keyboardMotion";
import { stageBrowserFile } from "../platform/pickedFiles";
import {
  MessageEntityPreview,
  type GetContactInfo,
  type GetMintIcon,
  type GetTokenInfo,
} from "./MessagePills";
import { useChatActions } from "./useChatActions";

const EMOJI_SUGGESTION_LIMIT = 8;
const ENTITY_IN_DRAFT = /npub1|cashu/i;

type ChatActions = ReturnType<typeof useChatActions>;

export interface ChatCommands extends Pick<
  ChatActions,
  "react" | "declinePaymentRequest" | "copy" | "deleteMessage"
> {
  readonly reply: (message: LocalNostrMessage) => void;
  readonly edit: (message: LocalNostrMessage) => void;
  readonly clearDraft: () => void;
}

export interface ChatComposerProps {
  readonly chatId: string;
  readonly contact: ChatSelectedContact;
  readonly chatMessages: LocalNostrMessage[];
  readonly hasRecipient: boolean;
  readonly formatDisplayedAmountText: (amount: number) => string;
  readonly onSent: () => void;
  readonly commandsRef: Ref<ChatCommands>;
  readonly payment: {
    readonly canPay: boolean;
    readonly canRequest: boolean;
    readonly canStartPay: boolean;
    readonly busy: boolean;
    readonly isFeedbackContact: boolean;
    readonly pay: () => void;
    readonly request: () => void;
  };
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
}

export const ChatComposer = memo(function ChatComposer({
  chatId,
  contact,
  chatMessages,
  hasRecipient,
  formatDisplayedAmountText,
  onSent,
  commandsRef,
  payment,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
}: ChatComposerProps) {
  const { lang, t } = useTranslation();
  const ownNpub = useAtomValue(currentNpubAtom);
  const actions = useChatActions(chatId, contact, chatMessages, onSent);
  const { attachments, composer, listing } = actions;
  const draft = composer.text;
  const setDraft = composer.setText;
  const { editContext, replyContext } = composer;
  const inputRef = useRef<MessageInputHandle>(null);
  const { progress: headerOpenProgress, arm: armHeaderReveal } =
    useKeyboardRevealSync();
  const pickAttachments = usePickFiles(
    { title: t("chatImageAttach"), multiple: true, accept: "imagesAndPdf" },
    attachments.add,
  );
  const requestTarget = useTourTarget("chat-request");
  const payTarget = useTourTarget("chat-pay");
  const inputTarget = useTourTarget("chat-input");
  const [caret, setCaret] = useState(draft.length);
  const [menuOpen, setMenuOpen] = useState(false);

  const reply = useCallback(
    (m: LocalNostrMessage) => {
      armHeaderReveal();
      inputRef.current?.focus();
      composer.onReplyToChatMessage(m);
    },
    [armHeaderReveal, composer],
  );
  const edit = useCallback(
    (m: LocalNostrMessage) => {
      armHeaderReveal();
      inputRef.current?.focus();
      composer.onEditChatMessage(m);
    },
    [armHeaderReveal, composer],
  );
  const { react, declinePaymentRequest, copy, deleteMessage } = actions;
  const clearDraft = composer.clear;
  useImperativeHandle(
    commandsRef,
    () => ({
      react,
      declinePaymentRequest,
      copy,
      deleteMessage,
      reply,
      edit,
      clearDraft,
    }),
    [
      clearDraft,
      copy,
      declinePaymentRequest,
      deleteMessage,
      edit,
      react,
      reply,
    ],
  );

  const replyPreviewText = useMemo(() => {
    if (replyContext?.replyToContent)
      return formatChatMessagePreviewText({
        content: replyContext.replyToContent,
        formatDisplayedAmountText,
        t,
      });
    if (!replyContext?.replyToId) return "";
    const replied = chatMessages.find(
      (m) => (m.rumorId ?? "").trim() === replyContext.replyToId,
    );
    return formatChatMessagePreviewText({
      content: replied?.content ?? "",
      deleted: replied ? isDeletedMessage(replied) : false,
      direction: replied?.direction ?? null,
      formatDisplayedAmountText,
      t,
    });
  }, [chatMessages, formatDisplayedAmountText, replyContext, t]);

  const mentionQuery = useMemo(
    () => getMessageMentionQuery(draft, caret),
    [caret, draft],
  );
  const mentionContacts = useMentionContacts(mentionQuery !== null);
  const mentionListings = useMentionListings(
    mentionQuery !== null && !editContext,
  );
  const mentionSuggestions = useMemo(
    () =>
      mentionQuery
        ? getMessageMentionSuggestions(
            [...mentionContacts],
            mentionQuery.query,
            ownNpub,
          )
        : [],
    [mentionContacts, mentionQuery, ownNpub],
  );
  const listingSuggestions = useMemo(
    () =>
      mentionQuery && !editContext
        ? getListingMentionSuggestions(mentionListings, mentionQuery.query)
        : [],
    [editContext, mentionListings, mentionQuery],
  );
  const listingPriceText = useListingPriceText();
  const attachedListing = editContext ? null : listing.attached;
  const emojiShortcode = useMemo(
    () => getEmojiShortcodeQuery(draft, caret),
    [caret, draft],
  );
  const emojiIndex = useEmojiSearchIndex(emojiShortcode !== null, lang);
  const emojiSuggestions = useMemo(
    () =>
      emojiShortcode && emojiIndex
        ? searchEmojis(emojiIndex, emojiShortcode.query, EMOJI_SUGGESTION_LIMIT)
        : [],
    [emojiIndex, emojiShortcode],
  );
  useEffect(() => {
    if (attachedListing) inputRef.current?.focus();
  }, [attachedListing]);

  const replace = (next: { caret: number; value: string }) => {
    setDraft(next.value);
    setCaret(next.caret);
    inputRef.current?.focus();
  };
  const selectMention = (s: MessageMentionSuggestion) => {
    if (mentionQuery)
      replace(applyMessageMentionSuggestion(draft, mentionQuery, s));
  };
  const selectListing = ({ shared }: MessageMentionListing) => {
    if (!mentionQuery) return;
    replace(removeMessageMentionQuery(draft, mentionQuery));
    listing.attach(shared);
  };
  const selectEmoji = (emoji: string) => {
    if (emojiShortcode)
      replace(applyEmojiShortcode(draft, emojiShortcode, emoji));
  };

  const hasDraft = Boolean(draft.trim());
  const stagedFiles = editContext ? [] : attachments.files;
  const canAttach = hasRecipient && !editContext;
  const actionsSunk = useComposerSunk();
  const hasMessage =
    hasDraft || attachedListing !== null || stagedFiles.length > 0;
  const canSend = hasRecipient && !actions.chatSendIsBusy && hasMessage;
  const showMenu = (hasDraft || stagedFiles.length > 0) && !editContext;
  if (menuOpen && !showMenu) setMenuOpen(false);
  const pick = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };
  const payIcon = payment.isFeedbackContact ? "HeartHandshake" : "HandCoins";
  const payLabel = payment.isFeedbackContact ? t("donate") : t("pay");
  const payDisabled = payment.busy || !payment.canStartPay;
  const submit = () => {
    if (canSend) void actions.send();
  };

  const hasHeader =
    replyContext ||
    editContext ||
    attachedListing ||
    stagedFiles.length > 0 ||
    emojiSuggestions.length > 0 ||
    mentionSuggestions.length > 0 ||
    listingSuggestions.length > 0 ||
    ENTITY_IN_DRAFT.test(draft);

  const header = hasHeader ? (
    <>
      {replyContext ? (
        <ReplyPreview
          author={t("chatReplyingTo")}
          body={replyPreviewText || t("chatReplyUnavailable")}
          dismiss={{ label: t("close"), onPress: composer.onCancelReply }}
        />
      ) : null}
      {editContext ? (
        <ReplyPreview
          author={t("chatEditing")}
          body={editContext.originalContent || t("chatEmpty")}
          dismiss={{ label: t("close"), onPress: composer.onCancelEdit }}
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
        <AttachmentTray
          accessibilityLabel={t("chatAttachments")}
          items={stagedFiles.map((f) => ({
            id: f.id,
            name: f.name,
            previewUri: f.previewUri ?? undefined,
          }))}
          removeLabel={(item) => `${t("chatAttachmentRemove")}: ${item.name}`}
          onRemove={(id) => {
            const file = stagedFiles.find((f) => f.id === id);
            if (file) attachments.remove(file);
          }}
          add={{ label: t("chatImageAttach"), onPress: pickAttachments.pick }}
          disabled={actions.chatSendIsBusy}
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
      {emojiSuggestions.length > 0 ? (
        <Stack
          paddingVertical="$xs"
          paddingHorizontal="$md"
          borderRadius="$control"
          backgroundColor="$surfaceRaised"
        >
          <EmojiPicker
            accessibilityLabel={t("chatEmojiSuggestions")}
            emojis={emojiSuggestions}
            onSelect={selectEmoji}
          />
        </Stack>
      ) : null}
      {mentionSuggestions.length > 0 || listingSuggestions.length > 0 ? (
        <Stack
          role="list"
          maxHeight="$qr"
          overflow="scroll"
          paddingVertical="$xs"
          paddingHorizontal="$md"
          borderRadius="$control"
          backgroundColor="$surfaceRaised"
        >
          {mentionSuggestions.map((s) =>
            s.kind === "group" ? (
              <ListRow
                key={`group-${s.groupName}`}
                title={`@${s.groupName}`}
                meta={t("chatMentionGroupCount").replace(
                  "{count}",
                  String(s.contacts.length),
                )}
                chevron={false}
                onPress={() => selectMention(s)}
              />
            ) : (
              <ListRow
                key={`contact-${s.contact.npub}`}
                testID="chat-mention-suggestion"
                leading={
                  <Avatar
                    name={s.contact.name}
                    uri={
                      getNpubMessageContactInfo(s.contact.npub)?.pictureUrl ??
                      undefined
                    }
                    size="sm"
                  />
                }
                title={s.contact.name}
                meta={s.contact.groupName ?? undefined}
                chevron={false}
                onPress={() => selectMention(s)}
              />
            ),
          )}
          {listingSuggestions.length > 0 ? (
            <Stack role="group" aria-label={t("chatMentionListings")}>
              <Text eyebrow paddingTop="$xs">
                {t("chatMentionListings")}
              </Text>
              {listingSuggestions.map((s) => (
                <ListRow
                  key={`listing-${s.shared.author}-${s.shared.listing.id}`}
                  icon="Package"
                  title={s.shared.listing.title}
                  description={
                    s.authorName === null
                      ? t("listingYours")
                      : firstName(s.authorName)
                  }
                  value={listingPriceText(s.shared.listing)}
                  chevron={false}
                  onPress={() => selectListing(s)}
                  testID="chat-mention-listing"
                />
              ))}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </>
  ) : null;

  return (
    <>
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
                        onPress={pick(pickAttachments.pick)}
                        disabled={!canAttach}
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
              onPasteImages={
                canAttach
                  ? (files) => attachments.add(files.map(stageBrowserFile))
                  : undefined
              }
              placeholder={t("chatPlaceholder")}
              trailing={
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
                      loading={actions.chatSendIsBusy}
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
                      onPress={pickAttachments.pick}
                      disabled={!canAttach}
                    />
                  </Reveal>
                </Row>
              }
            />
          </Stack>
        </MessageComposerFrame>
      </Stack>
      {pickAttachments.sheet}
    </>
  );
});

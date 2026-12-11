import {
  applyEmojiShortcode,
  getEmojiShortcodeQuery,
  searchEmojis,
} from "@linky-fit/linky-core/lib/emojiSearch";
import type { SharedListing } from "@linky-fit/linkstr";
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
import { useMentionContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import type {
  EditChatContext,
  ReplyContext,
} from "@linky-fit/linky-core/state/messages/chat";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages/useEmojiSearchIndex";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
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
  type MessageInputHandle,
  type RevealProgress,
  useTourTarget,
} from "@linky-fit/ui";
import { useEffect, useMemo, useState, type RefObject } from "react";
import {
  MessageEntityPreview,
  type GetContactInfo,
  type GetMintIcon,
  type GetTokenInfo,
} from "./MessagePills";
import { useComposerSunk } from "../navigation/composerDock";
import type { StagedFile } from "../platform/stagedFile";

const EMOJI_SUGGESTION_LIMIT = 8;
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
  const { lang, t } = useTranslation();
  const [caret, setCaret] = useState(draft.length);
  const [menuOpen, setMenuOpen] = useState(false);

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
  }, [attachedListing, inputRef]);

  const replace = (next: { caret: number; value: string }) => {
    setDraft(next.value);
    setCaret(next.caret);
    inputRef.current?.focus();
  };
  const selectMention = (suggestion: MessageMentionSuggestion) => {
    if (mentionQuery)
      replace(applyMessageMentionSuggestion(draft, mentionQuery, suggestion));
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
  const actionsSunk = useComposerSunk();
  const hasMessage =
    hasDraft || attachedListing !== null || stagedFiles.length > 0;
  const showMenu = (hasDraft || stagedFiles.length > 0) && !editContext;
  if (menuOpen && !showMenu) setMenuOpen(false);
  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const payIcon = payment.isFeedbackContact ? "HeartHandshake" : "HandCoins";
  const payLabel = payment.isFeedbackContact ? t("donate") : t("pay");
  const payDisabled = payment.busy || !payment.canStartPay;
  const submit = () => {
    if (canSend) void onSend();
  };

  const header =
    replyContext ||
    editContext ||
    attachedListing ||
    stagedFiles.length > 0 ||
    emojiSuggestions.length > 0 ||
    mentionSuggestions.length > 0 ||
    listingSuggestions.length > 0 ||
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
          <AttachmentTray
            accessibilityLabel={t("chatAttachments")}
            items={stagedFiles.map((file) => ({
              id: file.id,
              name: file.name,
              previewUri: file.previewUri ?? undefined,
            }))}
            removeLabel={(item) => `${t("chatAttachmentRemove")}: ${item.name}`}
            onRemove={(id) => {
              const file = stagedFiles.find((staged) => staged.id === id);
              if (file) attachments.remove(file);
            }}
            add={{ label: t("chatImageAttach"), onPress: attachments.add }}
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
            {mentionSuggestions.map((suggestion) =>
              suggestion.kind === "group" ? (
                <ListRow
                  key={`group-${suggestion.groupName}`}
                  title={`@${suggestion.groupName}`}
                  meta={t("chatMentionGroupCount").replace(
                    "{count}",
                    String(suggestion.contacts.length),
                  )}
                  chevron={false}
                  onPress={() => selectMention(suggestion)}
                />
              ) : (
                <ListRow
                  key={`contact-${suggestion.contact.npub}`}
                  testID="chat-mention-suggestion"
                  leading={
                    <Avatar
                      name={suggestion.contact.name}
                      uri={
                        getNpubMessageContactInfo(suggestion.contact.npub)
                          ?.pictureUrl ?? undefined
                      }
                      size="sm"
                    />
                  }
                  title={suggestion.contact.name}
                  meta={suggestion.contact.groupName ?? undefined}
                  chevron={false}
                  onPress={() => selectMention(suggestion)}
                />
              ),
            )}
            {listingSuggestions.length > 0 ? (
              <Stack role="group" aria-label={t("chatMentionListings")}>
                <Text eyebrow paddingTop="$xs">
                  {t("chatMentionListings")}
                </Text>
                {listingSuggestions.map((suggestion) => (
                  <ListRow
                    key={`listing-${suggestion.shared.author}-${suggestion.shared.listing.id}`}
                    icon="Package"
                    title={suggestion.shared.listing.title}
                    description={
                      suggestion.authorName === null
                        ? t("listingYours")
                        : firstName(suggestion.authorName)
                    }
                    value={listingPriceText(suggestion.shared.listing)}
                    chevron={false}
                    onPress={() => selectListing(suggestion)}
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

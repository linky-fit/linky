import { useAtomValue } from "@linky-fit/linkstr-react";
import * as LC from "@linky-fit/linky-core/lib/chat";
import * as RCol from "@linky-fit/linky-core/react/collaboration";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import { useEmojiSearchIndex } from "@linky-fit/linky-core/react/messages";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session";
import {
  firstName,
  type LocalNostrMessage as Msg,
} from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as React from "react";
import { usePickFiles } from "../files/usePickFiles";
import { useKeyboardRevealSync } from "../navigation/keyboardMotion";
import { useComposerSunk } from "../navigation/navigate";
import { stageBrowserFile } from "../platform/files";
import * as Messa from "./MessagePills";
import { useChatActions } from "./useChatActions";
const ENTITY_RE = /npub1|cashu/i;
type ChatActions = ReturnType<typeof useChatActions>;
export interface ChatCommands extends Pick<
  ChatActions,
  "react" | "declinePaymentRequest" | "copy" | "deleteMessage"
> {
  readonly reply: (message: Msg) => void;
  readonly edit: (message: Msg) => void;
  readonly clearDraft: () => void;
}
export interface ChatComposerHelpers {
  readonly fmt: (amount: number) => string;
  readonly tokenInfo: Messa.GetTokenInfo;
  readonly mintIcon: Messa.GetMintIcon;
  readonly contactInfo: Messa.GetContactInfo;
}
interface ChatComposerProps {
  readonly chatId: string;
  readonly contact: RCon.ChatSelectedContact;
  readonly messages: Msg[];
  readonly hasRecipient: boolean;
  readonly onSent: () => void;
  readonly commandsRef: React.Ref<ChatCommands>;
  readonly helpers: ChatComposerHelpers;
  readonly payment: {
    readonly canPay: boolean;
    readonly canRequest: boolean;
    readonly canStartPay: boolean;
    readonly busy: boolean;
    readonly isFeedbackContact: boolean;
    readonly pay: () => void;
    readonly request: () => void;
  };
}
export const ChatComposer = React.memo(function ChatComposer(
  p: ChatComposerProps,
) {
  const { messages, helpers, payment } = p;
  const { lang, t } = useTranslation();
  const ownNpub = useAtomValue(currentNpubAtom);
  const actions = useChatActions(p.chatId, p.contact, messages, p.onSent);
  const { attachments, composer, listing } = actions;
  const {
    text: draft,
    setText: setDraft,
    editContext,
    replyContext,
  } = composer;
  const inputRef = React.useRef<UI.MessageInputHandle>(null);
  const { progress: headerOpenProgress, arm: armHeaderReveal } =
    useKeyboardRevealSync();
  const pickAttachments = usePickFiles(
    { title: t("chatImageAttach"), multiple: true, accept: "imagesAndPdf" },
    attachments.add,
  );
  const requestTarget = UI.useTourTarget("chat-request");
  const payTarget = UI.useTourTarget("chat-pay");
  const inputTarget = UI.useTourTarget("chat-input");
  const [caret, setCaret] = React.useState(draft.length);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const { react, declinePaymentRequest, copy, deleteMessage } = actions;
  const {
    clear: clearDraft,
    onReplyToChatMessage,
    onEditChatMessage,
  } = composer;
  React.useImperativeHandle(
    p.commandsRef,
    () => {
      const focus = (fn: (m: Msg) => void) => (m: Msg) => {
        armHeaderReveal();
        inputRef.current?.focus();
        fn(m);
      };
      return {
        react,
        declinePaymentRequest,
        copy,
        deleteMessage,
        reply: focus(onReplyToChatMessage),
        edit: focus(onEditChatMessage),
        clearDraft,
      };
    },
    [
      armHeaderReveal,
      clearDraft,
      copy,
      declinePaymentRequest,
      deleteMessage,
      onEditChatMessage,
      onReplyToChatMessage,
      react,
    ],
  );
  const replyPreview = React.useMemo(() => {
    if (!replyContext) return "";
    const hasText = Boolean(replyContext.replyToContent);
    if (!hasText && !replyContext.replyToId) return "";
    const m = hasText
      ? undefined
      : messages.find(
          (x) => (x.rumorId ?? "").trim() === replyContext.replyToId,
        );
    return LC.formatChatMessagePreviewText({
      content: replyContext.replyToContent ?? m?.content ?? "",
      deleted: m ? LC.isDeletedMessage(m) : false,
      ...(hasText ? {} : { direction: m?.direction ?? null }),
      formatDisplayedAmountText: helpers.fmt,
      t,
    });
  }, [helpers.fmt, messages, replyContext, t]);
  const mq = React.useMemo(
    () => LC.getMessageMentionQuery(draft, caret),
    [caret, draft],
  );
  const mContacts = RCon.useMentionContacts(mq !== null);
  const mListings = RCol.useMentionListings(mq !== null && !editContext);
  const mentions = React.useMemo(
    () =>
      mq
        ? LC.getMessageMentionSuggestions([...mContacts], mq.query, ownNpub)
        : [],
    [mContacts, mq, ownNpub],
  );
  const listings = React.useMemo(
    () =>
      mq && !editContext
        ? LC.getListingMentionSuggestions(mListings, mq.query)
        : [],
    [editContext, mListings, mq],
  );
  const priceText = RCol.useListingPriceText();
  const attached = editContext ? null : listing.attached;
  const emojiQ = React.useMemo(
    () => LC.getEmojiShortcodeQuery(draft, caret),
    [caret, draft],
  );
  const emojiIdx = useEmojiSearchIndex(emojiQ !== null, lang);
  const emojis = React.useMemo(
    () =>
      emojiQ && emojiIdx ? LC.searchEmojis(emojiIdx, emojiQ.query, 8) : [],
    [emojiIdx, emojiQ],
  );
  React.useEffect(() => {
    if (attached) inputRef.current?.focus();
  }, [attached]);
  const replace = (next: { caret: number; value: string }) => {
    setDraft(next.value);
    setCaret(next.caret);
    inputRef.current?.focus();
  };
  const hasDraft = Boolean(draft.trim());
  const files = editContext ? [] : attachments.files;
  const canAttach = p.hasRecipient && !editContext;
  const actionsSunk = useComposerSunk();
  const hasMessage = hasDraft || attached !== null || files.length > 0;
  const canSend = p.hasRecipient && !actions.chatSendIsBusy && hasMessage;
  const showMenu = (hasDraft || files.length > 0) && !editContext;
  if (menuOpen && !showMenu) setMenuOpen(false);
  const pick = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };
  const payIcon = payment.isFeedbackContact ? "HeartHandshake" : "HandCoins";
  const payLabel = payment.isFeedbackContact ? t("donate") : t("pay");
  const payDisabled = payment.busy || !payment.canStartPay;
  const submit = () => canSend && void actions.send();
  const hasEntity = ENTITY_RE.test(draft);
  const banners: Array<readonly [string, string, string, string, () => void]> =
    [
      ...(replyContext
        ? [
            [
              "reply",
              t("chatReplyingTo"),
              replyPreview || t("chatReplyUnavailable"),
              t("close"),
              composer.onCancelReply,
            ] as const,
          ]
        : []),
      ...(editContext
        ? [
            [
              "edit",
              t("chatEditing"),
              editContext.originalContent || t("chatEmpty"),
              t("close"),
              composer.onCancelEdit,
            ] as const,
          ]
        : []),
      ...(attached
        ? [
            [
              "listing",
              attached.listing.title,
              priceText(attached.listing),
              t("chatListingRemove"),
              listing.clear,
            ] as const,
          ]
        : []),
    ];
  const hasHeader = Boolean(
    banners.length ||
    files.length ||
    emojis.length ||
    mentions.length ||
    listings.length ||
    hasEntity,
  );
  const header = hasHeader ? (
    <>
      {banners.map(([key, author, body, label, onPress]) => (
        <UI.ReplyPreview
          key={key}
          author={author}
          body={body}
          dismiss={{ label, onPress }}
        />
      ))}
      {files.length > 0 && (
        <UI.AttachmentTray
          accessibilityLabel={t("chatAttachments")}
          items={files.map((f) => ({
            id: f.id,
            name: f.name,
            previewUri: f.previewUri ?? undefined,
          }))}
          removeLabel={(item) => `${t("chatAttachmentRemove")}: ${item.name}`}
          onRemove={(id) => {
            const f = files.find((x) => x.id === id);
            if (f) attachments.remove(f);
          }}
          add={{ label: t("chatImageAttach"), onPress: pickAttachments.pick }}
          disabled={actions.chatSendIsBusy}
        />
      )}
      {hasEntity && (
        <UI.Stack testID="chat-draft-entities" paddingHorizontal="$sm">
          <Messa.MessageEntityPreview
            content={draft}
            direction={null}
            getCashuTokenMessageInfo={helpers.tokenInfo}
            getMintIconUrl={helpers.mintIcon}
            getNpubMessageContactInfo={helpers.contactInfo}
          />
        </UI.Stack>
      )}
      {emojis.length > 0 && (
        <UI.Stack
          paddingVertical="$xs"
          paddingHorizontal="$md"
          borderRadius="$control"
          backgroundColor="$surfaceRaised"
        >
          <UI.EmojiPicker
            accessibilityLabel={t("chatEmojiSuggestions")}
            emojis={emojis}
            onSelect={(e) =>
              emojiQ && replace(LC.applyEmojiShortcode(draft, emojiQ, e))
            }
          />
        </UI.Stack>
      )}
      {(mentions.length > 0 || listings.length > 0) && (
        <UI.Stack
          role="list"
          maxHeight="$qr"
          overflow="scroll"
          paddingVertical="$xs"
          paddingHorizontal="$md"
          borderRadius="$control"
          backgroundColor="$surfaceRaised"
        >
          {mentions.map((s) => {
            const onPress = () =>
              mq && replace(LC.applyMessageMentionSuggestion(draft, mq, s));
            return s.kind === "group" ? (
              <UI.ListRow
                key={`group-${s.groupName}`}
                title={`@${s.groupName}`}
                meta={t("chatMentionGroupCount").replace(
                  "{count}",
                  String(s.contacts.length),
                )}
                chevron={false}
                onPress={onPress}
              />
            ) : (
              <UI.ListRow
                key={`contact-${s.contact.npub}`}
                testID="chat-mention-suggestion"
                leading={
                  <UI.Avatar
                    name={s.contact.name}
                    uri={
                      helpers.contactInfo(s.contact.npub)?.pictureUrl ??
                      undefined
                    }
                    size="sm"
                  />
                }
                title={s.contact.name}
                meta={s.contact.groupName ?? undefined}
                chevron={false}
                onPress={onPress}
              />
            );
          })}
          {listings.length > 0 && (
            <UI.Stack role="group" aria-label={t("chatMentionListings")}>
              <UI.Text eyebrow paddingTop="$xs">
                {t("chatMentionListings")}
              </UI.Text>
              {listings.map((s) => (
                <UI.ListRow
                  key={`listing-${s.shared.author}-${s.shared.listing.id}`}
                  icon="Package"
                  title={s.shared.listing.title}
                  description={
                    s.authorName === null
                      ? t("listingYours")
                      : firstName(s.authorName)
                  }
                  value={priceText(s.shared.listing)}
                  chevron={false}
                  onPress={() => {
                    if (!mq) return;
                    replace(LC.removeMessageMentionQuery(draft, mq));
                    listing.attach(s.shared);
                  }}
                  testID="chat-mention-listing"
                />
              ))}
            </UI.Stack>
          )}
        </UI.Stack>
      )}
    </>
  ) : null;
  return (
    <>
      <UI.Stack testID="chat-compose">
        <UI.MessageComposerFrame
          header={header}
          headerOpenProgress={headerOpenProgress}
          actionsShown={!hasMessage}
          actionsSunk={actionsSunk}
          actions={
            payment.canPay ? (
              <>
                {payment.canRequest && (
                  <UI.Button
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
                  </UI.Button>
                )}
                <UI.Button
                  icon={payIcon}
                  borderRadius="$pill"
                  $compact={{ flex: 1 }}
                  onPress={payment.pay}
                  disabled={payDisabled}
                  testID="chat-pay"
                  ref={payTarget}
                >
                  {payLabel}
                </UI.Button>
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
                      <UI.ComposerMenuItem
                        icon="Images"
                        tone="info"
                        label={t("chatMenuAttach")}
                        onPress={pick(pickAttachments.pick)}
                        disabled={!canAttach}
                      />
                      {payment.canPay && payment.canRequest && (
                        <UI.ComposerMenuItem
                          icon="Request"
                          tone="neutral"
                          label={t("requestPayment")}
                          onPress={pick(payment.request)}
                          disabled={payment.busy}
                        />
                      )}
                      {payment.canPay && (
                        <UI.ComposerMenuItem
                          icon={payIcon}
                          label={payLabel}
                          onPress={pick(payment.pay)}
                          disabled={payDisabled}
                        />
                      )}
                    </>
                  ),
                }
              : undefined
          }
        >
          <UI.Stack ref={inputTarget}>
            <UI.MessageInput
              ref={inputRef}
              testID="chat-input"
              value={draft}
              onChangeText={setDraft}
              onCaretChange={setCaret}
              onSubmit={submit}
              onPasteImages={
                canAttach
                  ? (fs) => attachments.add(fs.map(stageBrowserFile))
                  : undefined
              }
              placeholder={t("chatPlaceholder")}
              trailing={
                <UI.Row gap="$none">
                  <UI.Reveal shown={hasMessage} axis="x">
                    <UI.IconButton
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
                  </UI.Reveal>
                  <UI.Reveal shown={!hasMessage} axis="x">
                    <UI.IconButton
                      icon="Images"
                      variant="secondary"
                      size="sm"
                      fullTouchTarget
                      accessibilityLabel={t("chatImageAttach")}
                      onPress={pickAttachments.pick}
                      disabled={!canAttach}
                    />
                  </UI.Reveal>
                </UI.Row>
              }
            />
          </UI.Stack>
        </UI.MessageComposerFrame>
      </UI.Stack>
      {pickAttachments.sheet}
    </>
  );
});

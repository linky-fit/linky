import { SafetyButton, ReportWarning } from "../contacts/Moderation";
import {
  encodeNpub,
  identityFromNsec,
  MAX_GROUP_RECIPIENTS,
  parseSharedListingMessage,
  type Pubkey,
} from "@linky-fit/linkstr";
import { chatMessagePlainText } from "@linky-fit/linky-core/lib/chatMessageDisplay";
import { useOpenNpubMessageContact } from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import { useAttachedListing } from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import { useListingPriceText } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useNpubMessageContactInfo } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useMintIcons } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import {
  groupId,
  isGroupPayment,
} from "@linky-fit/linky-core/lib/groupConversations";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  type GroupConversation,
  useGroupComposer,
  useGroupRename,
  useGroupConversations,
} from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  formatChatDayLabel,
  normalizeLocale,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { normalizeSearchText } from "@linky-fit/linky-core/utils/searchText";
import {
  Avatar,
  Button,
  Chip,
  Divider,
  EmptyState,
  GroupAvatar,
  Icon,
  IconButton,
  ListRow,
  LoadingState,
  DaySeparator,
  MessageLink,
  MessageTimeReserve,
  type MessageInputHandle,
  ReplyPreview,
  MessageComposerFrame,
  MessageInput,
  Pressable,
  Row,
  ScrollView,
  Sheet,
  Stack,
  Text,
  TextField,
  VirtualList,
  VirtualListHighlight,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import {
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { Platform } from "react-native";
import {
  formatChatTime,
  messageLayout,
  parseInlineEntities,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { useCopyText } from "../contacts/clipboard";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { SharedListingCard } from "../collaboration/SharedListingCard";
import { ContactPill, MessageEntityPreview } from "./MessagePills";
import { useComposerText } from "./useComposerText";
import { useMentionPicker } from "./MentionPicker";
import { useGroupSeen } from "./groupSeenReceipts";
import { useLocalReadCursor } from "./localReadCursor";
import { useStagedAttachments } from "../files/stagedAttachments";
import { uploadStagedFile } from "../files/privateFileUpload";
import { usePickFiles } from "../files/usePickFiles";
import { stageBrowserFile } from "../platform/pickedFiles";
import { PrivateAttachment, StagedAttachments } from "./ChatAttachments";
import { createMessageIdSet } from "./conversationStores";
import { groupMessageBody, groupRenameText } from "./groupMessageText";
import { ChatBubble, UnreadDivider } from "./ChatBubble";
import { MessageMenuHost } from "./ChatMessageMenuHost";
import { useKeyboardRevealSync } from "../navigation/keyboardMotion";
import { AppScreen } from "../navigation/AppScreen";
import { ConversationPanel } from "./ConversationPanel";
import { useConversationPanel } from "./useConversationPanel";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, type RouteOf } from "../navigation/routes";

const contactsPath = routePath({ kind: "contacts" });
const NPUB_IN_DRAFT = /npub1/i;
// A group refuses tokens, so its draft shows none.
const noToken = () => null;

export function NewGroupScreen() {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  const { me, contacts, groups, start, nameOf } = useGroupConversations();
  const pictures = useNostrPictureByNpub();
  const [subject, setSubject] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Pubkey[]>([]);
  const query = normalizeSearchText(search);
  const visible = contacts.filter(
    ({ name, npub }) =>
      normalizeSearchText(name).includes(query) || npub.includes(query),
  );
  const id = me && groupId([...selected, me]);
  const existing = groups?.find(
    (group) => group.id === id && group.messages.length > 0,
  );
  const invalidSubject = !existing && isGroupPayment(subject);
  const canStart =
    me !== null &&
    groups !== undefined &&
    selected.length >= 2 &&
    !invalidSubject &&
    selected.every((key) => contacts.some((contact) => contact.pubkey === key));
  const remove = (key: Pubkey) =>
    setSelected(selected.filter((other) => other !== key));

  return (
    <AppScreen
      route={{ kind: "newGroup" }}
      fill
      footer={
        <Button
          testID="group-start"
          disabled={!canStart}
          onPress={() =>
            replace({
              kind: "groupConversation",
              id: existing?.id ?? start(selected, subject.trim()),
            })
          }
        >
          {t(existing ? "groupOpen" : "continue")}
        </Button>
      }
    >
      <VirtualList
        data={visible}
        keyOf={(contact) => contact.pubkey}
        header={
          <Stack gap="$md" paddingBottom="$sm">
            {existing ? (
              <Text variant="label">{t("groupExisting")}</Text>
            ) : (
              <TextField
                testID="group-subject"
                label={t("groupSubject")}
                value={subject}
                onChangeText={setSubject}
                error={invalidSubject ? t("groupToken") : undefined}
                maxLength={80}
              />
            )}
            <Text variant="caption" color="$colorSubtle">
              {t("groupAudience")}
            </Text>
            <Row justifyContent="space-between">
              <Text variant="label">
                {t("groupPick").replace("{max}", String(MAX_GROUP_RECIPIENTS))}
              </Text>
              <Text variant="caption" color="$colorMuted">
                {selected.length} / {MAX_GROUP_RECIPIENTS}
              </Text>
            </Row>
            {selected.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                <Row gap="$xs">
                  {selected.map((key) => (
                    <Chip
                      key={key}
                      label={nameOf(key)}
                      removable
                      selected
                      onPress={() => remove(key)}
                    />
                  ))}
                </Row>
              </ScrollView>
            ) : null}
            <TextField
              testID="group-search"
              label={t("contactsSearchPlaceholder")}
              hideLabel
              placeholder={t("contactsSearchPlaceholder")}
              value={search}
              onChangeText={setSearch}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Stack>
        }
        empty={
          <EmptyState
            title={t(query ? "contactSearchNoResult" : "groupNoContacts")}
          />
        }
        renderItem={({ name, pubkey, npub }) => {
          const picked = selected.includes(pubkey);
          return (
            <ListRow
              testID={`group-contact-${npub}`}
              title={name}
              description={formatShortNpub(npub)}
              leading={
                <Avatar
                  name={name}
                  uri={contactPictureUrl(npub, pictures) ?? undefined}
                />
              }
              chevron={false}
              selected={picked}
              disabled={!picked && selected.length >= MAX_GROUP_RECIPIENTS}
              onPress={() => {
                if (picked) remove(pubkey);
                else {
                  setSelected([...selected, pubkey]);
                  setSearch("");
                }
              }}
            />
          );
        }}
      />
    </AppScreen>
  );
}

const idOf = (group: GroupConversation) => group.id;

export function GroupConversationScreen() {
  const { t } = useTranslation();
  const route = useRoute("groupConversation");
  const { groups, me, nameOf, savedNpubOf, chatIdOf, blocked } =
    useGroupConversations();
  const pictures = useNostrPictureByNpub();
  const result = useRouteItem("groupConversation", "id", groups ?? null, idOf);
  if (!route || !me || result._tag === "NotFound")
    return <Redirect href={contactsPath} />;
  if (result._tag === "Loading")
    return (
      <AppScreen route={route} fill>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );
  const group = result.value;
  const participants = group.recipients.map((pubkey) => {
    const savedNpub = savedNpubOf(pubkey);
    const npub = savedNpub ?? encodeNpub(pubkey);
    return {
      pubkey,
      name: nameOf(pubkey),
      npub,
      uri: blocked.has(pubkey)
        ? undefined
        : (contactPictureUrl(savedNpub, pictures) ??
          pictures[npub] ??
          undefined),
      saved: !!savedNpub,
      blocked: blocked.has(pubkey),
      chatId: chatIdOf(pubkey),
    };
  });
  return (
    <Conversation
      key={group.id}
      route={route}
      group={group}
      me={me}
      participants={participants}
    />
  );
}

interface Participant {
  readonly pubkey: Pubkey;
  readonly npub: string;
  readonly name: string;
  readonly uri: string | undefined;
  readonly saved: boolean;
  readonly blocked: boolean;
  /** The participant's own conversation with the user; null for one who cannot have it. */
  readonly chatId: string | null;
}

const problemCopy = {
  token: "groupToken",
  failed: "groupFailed",
  missingRelays: "groupMissingRelays",
  partial: "groupPartial",
  storage: "groupStorage",
} as const;

type GroupCommands = Pick<
  ReturnType<typeof useGroupComposer>,
  "select" | "react" | "deleteMessage"
>;

function Conversation({
  route,
  group,
  me,
  participants: people,
}: {
  route: RouteOf<"groupConversation">;
  group: GroupConversation;
  me: Pubkey;
  participants: readonly Participant[];
}) {
  const latest = group.messages[0];
  const { observe, seen, visibleKeys } = useLocalReadCursor(
    group.id,
    latest?.messageId,
    latest?.sentAt,
  );
  const [shownIds] = useState(createMessageIdSet);
  const onViewable = useCallback(
    (keys: readonly string[]) => {
      observe(keys);
      shownIds.add(keys);
    },
    [observe, shownIds],
  );
  const [unreadAfterSec] = useState(seen);
  const firstUnread = useMemo(
    () =>
      unreadAfterSec > 0
        ? group.messages.findLast(
            (message) => message.from !== me && message.sentAt > unreadAfterSec,
          )
        : undefined,
    [group.messages, me, unreadAfterSec],
  );
  const { t, lang } = useTranslation();
  const { push } = useNavigate();
  const {
    effectiveProfileName: profileName,
    effectiveProfilePicture: profilePicture,
  } = useEffectiveProfile();
  const [open, setOpen] = useState(false);
  const setUnknownNames = useAtomSet(unknownNamesAtom);
  const rename = useGroupRename(group);
  const openChat = (person: Participant) => {
    if (person.blocked || person.chatId === null) return;
    if (!person.saved)
      setUnknownNames((names) =>
        person.npub in names ? names : { ...names, [person.npub]: null },
      );
    setOpen(false);
    push({ kind: "chat", id: person.chatId });
  };
  const names = people.map((person) => person.name).join(", ");
  const blocked = people.some((person) => person.blocked);
  const seenBy = useGroupSeen(group, me, visibleKeys, blocked);
  const commands = useRef<GroupCommands>(null);
  const copy = useCopyText();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
  const openNpubContact = useOpenNpubMessageContact(useContactsNavigate(route));
  const { list, menu, lift, onSent } = useConversationPanel();
  const rows = useMemo(
    () =>
      group.messages.map((message, index, all) => ({
        message,
        ...messageLayout(
          all[index + 1] ?? null,
          message,
          all[index - 1] ?? null,
        ),
      })),
    [group.messages],
  );
  const byId = useMemo(
    () =>
      new Map<string, (typeof rows)[number]>(
        rows.map((row) => [row.message.messageId, row]),
      ),
    [rows],
  );
  const renderRow = (
    { message, startsDay, groupPosition, showTime }: (typeof rows)[number],
    preview = false,
  ) => {
    const sender = people.find((person) => person.pubkey === message.from);
    if (message.renamedTo !== null && !message.deleted && !preview)
      return (
        <Stack gap="$none">
          {startsDay ? (
            <DaySeparator
              label={formatChatDayLabel(message.sentAt * 1000, lang, t)}
            />
          ) : null}
          {message === firstUnread ? <UnreadDivider /> : null}
          <Row alignItems="center" justifyContent="center">
            <Text
              flexShrink={1}
              testID="group-renamed"
              variant="caption"
              color="$colorMuted"
              textAlign="center"
              paddingVertical="$sm"
            >
              {groupRenameText(
                message.renamedTo,
                sender?.name ?? t("nearbyYou"),
                t,
              )}
            </Text>
            {sender ? <SafetyButton compact peer={sender.pubkey} /> : null}
          </Row>
        </Stack>
      );
    const first = groupPosition === "first" || groupPosition === "single";
    const last = groupPosition === "last" || groupPosition === "single";
    const replied = message.replyTo && byId.get(message.replyTo)?.message;
    const author =
      replied &&
      (replied.from === me
        ? t("nearbyYou")
        : people.find((p) => p.pubkey === replied.from)?.name);
    const quote =
      !message.replyTo || message.deleted
        ? null
        : !replied
          ? t("chatReplyUnavailable")
          : `${author} · ${groupMessageBody(replied, t)}`;
    const time =
      showTime || message.edited
        ? formatChatTime(normalizeLocale(lang), message.sentAt) +
          (message.edited ? ` · ${t("chatEdited")}` : "")
        : "";
    const enabled = !preview && !message.deleted;
    const shared =
      message.deleted || message.image
        ? null
        : parseSharedListingMessage(message.text);
    let hasPill = false;
    const segments = parseInlineEntities(
      shared ? shared.note : message.text,
    ).map((entity) => {
      if (entity.kind === "link")
        return [
          <MessageLink key={entity.start} href={entity.url}>
            {entity.displayText}
          </MessageLink>,
          entity.trailingText,
        ];
      const contact =
        entity.kind === "npub" && getNpubMessageContactInfo(entity.npub);
      if (!contact) return entity.text;
      hasPill = true;
      return (
        <ContactPill
          key={entity.start}
          info={contact}
          onOpen={openNpubContact}
          showAdd={!contact.isSaved}
        />
      );
    });
    const plain = !quote && !message.deleted && !message.image && !shared;
    const isSeen = group.recipients.every((reader) => seenBy(message, reader));
    const bubble = (
      <ChatBubble
        messageId={message.messageId}
        testID="chat-bubble"
        direction={message.from === me ? "outgoing" : "incoming"}
        groupPosition={groupPosition}
        time={time}
        plain={plain && !hasPill}
        textLabel={groupMessageBody(message, t)}
        timeBelow={!!shared || hasPill}
        seenLabel={isSeen ? t("chatSeenShort") : undefined}
        timeOverlay={
          !!quote && (!!time || isSeen) && !message.image && !shared && !hasPill
        }
        actionsLabel={t("chatMessageActions")}
        onOpen={
          enabled
            ? (lifted) => menu.current?.open(message.messageId, lifted)
            : undefined
        }
        onReply={
          enabled && !blocked
            ? () => commands.current?.select("reply", message)
            : undefined
        }
        reactions={message.reactions}
        onReact={
          enabled && !blocked
            ? (emoji) => commands.current?.react(message, emoji)
            : undefined
        }
        quote={quote}
        onQuotePress={
          replied && !preview
            ? () =>
                list.current?.scrollToKey(replied.messageId, {
                  highlight: true,
                })
            : undefined
        }
      >
        {message.deleted ? (
          <Text color="$colorMuted" fontStyle="italic">
            {t("chatMessageDeleted")}
          </Text>
        ) : message.image ? (
          <PrivateAttachment
            payload={message.image}
            messageId={message.messageId}
            rumorId={message.messageId}
            shownIds={shownIds}
          />
        ) : shared ? (
          <Stack width="$qr" maxWidth="100%">
            <SharedListingCard
              shared={shared.shared}
              onOpen={() =>
                push({
                  kind: "listing",
                  id: {
                    author: shared.shared.author,
                    listingId: shared.shared.listing.id,
                  },
                })
              }
            />
            {shared.note ? (
              <>
                <Divider marginVertical="$xs" />
                <Text userSelect="text">{segments}</Text>
              </>
            ) : null}
          </Stack>
        ) : quote && !hasPill ? (
          <Text
            userSelect="text"
            {...(Platform.OS !== "web" && (time || isSeen)
              ? { "aria-label": message.text }
              : {})}
          >
            {segments}
            {time || isSeen ? (
              <MessageTimeReserve label={time} withIcon={isSeen} />
            ) : null}
          </Text>
        ) : hasPill ? (
          <Text userSelect="text">{segments}</Text>
        ) : (
          segments
        )}
      </ChatBubble>
    );
    if (preview) return bubble;
    return (
      <Stack gap="$none">
        {startsDay ? (
          <DaySeparator
            label={formatChatDayLabel(message.sentAt * 1000, lang, t)}
          />
        ) : null}
        {message === firstUnread ? <UnreadDivider /> : null}
        <VirtualListHighlight>
          {sender ? (
            <Row gap="$xs" alignItems="flex-end">
              <Stack width="$controlSm" gap="$none">
                {last ? (
                  <Pressable
                    testID="group-sender-avatar"
                    aria-label={t("groupOpenChat").replace(
                      "{name}",
                      () => sender.name,
                    )}
                    disabled={sender.blocked || sender.chatId === null}
                    onPress={() => openChat(sender)}
                  >
                    <Avatar size="sm" name={sender.name} uri={sender.uri} />
                  </Pressable>
                ) : null}
              </Stack>
              <Stack flex={1} gap="$none" minWidth={0}>
                {first ? (
                  <Pressable
                    alignSelf="flex-start"
                    maxWidth="100%"
                    testID="group-sender-name"
                    disabled={sender.blocked || sender.chatId === null}
                    onPress={() => openChat(sender)}
                  >
                    <Text
                      variant="caption"
                      bold
                      color="$colorSubtle"
                      numberOfLines={1}
                      paddingTop="$sm"
                    >
                      {sender.name}
                    </Text>
                  </Pressable>
                ) : null}
                {bubble}
              </Stack>
            </Row>
          ) : (
            bubble
          )}
        </VirtualListHighlight>
      </Stack>
    );
  };
  return (
    <MessageMenuHost
      ref={menu}
      lift={lift}
      resolve={(id, fileActions) => {
        const row = byId.get(id);
        if (!row || row.message.deleted || row.message.renamedTo !== null)
          return null;
        const { message } = row;
        const outgoing = message.from === me;
        const canAct = !blocked && !!commands.current;
        return {
          outgoing,
          details: {
            id: message.messageId,
            sentAt: message.sentAt,
            edited: message.edited,
            incoming: !outgoing,
            group: true,
            reactions: message.reactionEvents,
            recipients: people.map(({ name, uri, pubkey }) => ({
              name,
              uri,
              pubkey,
              author: pubkey === message.from,
              seen: seenBy(message, pubkey),
            })),
          },
          preview: () => renderRow(row, true),
          file: message.image,
          rumorId: message.messageId,
          actions: {
            canCopy: !message.image,
            canDelete: outgoing && canAct,
            canEdit:
              outgoing &&
              canAct &&
              !message.image &&
              !parseSharedListingMessage(message.text),
            canReplyOrReact: canAct,
            reactedWith: message.reactions
              .filter((r) => r.reactedByMe)
              .map((r) => r.emoji),
            onCopy: () => void copy(chatMessagePlainText(message.text)),
            onDelete: () => commands.current?.deleteMessage(message),
            onEdit: () => commands.current?.select("edit", message),
            onReply: () => commands.current?.select("reply", message),
            onReact: (emoji) => commands.current?.react(message, emoji),
            fileActions,
          },
        };
      }}
    >
      <AppScreen
        route={route}
        fill
        ownsKeyboard
        content={
          <Pressable
            testID="group-participants"
            aria-label={t("groupParticipants")}
            flexShrink={1}
            gap="$sm"
            onPress={() => setOpen(true)}
          >
            <GroupAvatar people={people} size="sm" />
            <Text variant="title" flexShrink={1} numberOfLines={1}>
              {group.subject || names}
            </Text>
            <Icon name="ChevronDown" size="sm" color="$colorMuted" />
          </Pressable>
        }
      >
        <ConversationPanel
          testID="group-messages"
          data={rows}
          keyOf={({ message }) => message.messageId}
          renderItem={renderRow}
          onViewableKeysChange={onViewable}
          lift={lift}
          list={list}
          composer={
            <GroupComposer
              ref={commands}
              group={group}
              me={me}
              people={people}
              onSent={onSent}
            />
          }
        />
        <Sheet
          open={open}
          onOpenChange={setOpen}
          title={t("groupParticipants")}
        >
          <GroupRename
            delivery={rename}
            nameOf={(key) =>
              people.find((person) => person.pubkey === key)?.name ??
              t("nearbyYou")
            }
            name={group.subject ?? ""}
            placeholder={names}
            disabled={blocked}
          />
          <Text variant="caption" color="$colorMuted">
            {t("groupAudience")}
          </Text>
          <ListRow
            leading={
              <Avatar
                name={profileName ?? t("nearbyYou")}
                uri={profilePicture ?? undefined}
              />
            }
            title={profileName || t("nearbyYou")}
            description={profileName ? t("nearbyYou") : undefined}
          />
          {people.map((person) => (
            <Stack key={person.pubkey}>
              <ListRow
                testID="group-participant"
                action={
                  <SafetyButton
                    compact
                    peer={person.pubkey}
                    onOpen={() => setOpen(false)}
                  />
                }
                chevron={!person.blocked && person.chatId !== null}
                {...(!person.blocked && person.chatId !== null
                  ? { onPress: () => openChat(person) }
                  : {})}
                leading={<Avatar name={person.name} uri={person.uri} />}
                title={person.name}
                description={
                  person.saved ? undefined : (
                    <Text variant="caption" color="$warningText">
                      {t(person.blocked ? "blocked" : "contactsSearchNotSaved")}
                    </Text>
                  )
                }
              />
              {!person.blocked ? (
                <ReportWarning
                  peer={person.pubkey}
                  onBlock={() => setOpen(false)}
                />
              ) : null}
            </Stack>
          ))}
        </Sheet>
      </AppScreen>
    </MessageMenuHost>
  );
}

function GroupComposer({
  ref,
  group,
  me,
  people,
  onSent,
}: {
  ref: Ref<GroupCommands>;
  group: GroupConversation;
  me: Pubkey;
  people: readonly Participant[];
  onSent: () => void;
}) {
  const { t } = useTranslation();
  const nsec = useAtomValue(currentNsecAtom);
  const blocked = people.some((person) => person.blocked);
  const ownNpub = useAtomValue(currentNpubAtom);
  const attachments = useStagedAttachments(group.id);
  const listing = useAttachedListing(group.id);
  const listingPriceText = useListingPriceText();
  const getNpubMessageContactInfo = useNpubMessageContactInfo();
  const picker = usePickFiles(
    { title: t("chatImageAttach"), multiple: true, accept: "imagesAndPdf" },
    attachments.add,
  );
  const {
    draft,
    setDraft,
    busy,
    send,
    problem,
    failed,
    select,
    context,
    target,
    cancel,
    react,
    deleteMessage,
    retryAction,
    retryText,
    retryingFile,
    clearError,
    removeFile,
    files,
  } = useGroupComposer(
    group,
    {
      ...attachments,
      upload: async (file) => {
        const privateKey = nsec && identityFromNsec(nsec)?.secretKey;
        if (!privateKey) throw new Error("Missing identity");
        return uploadStagedFile(file, { privateKey });
      },
    },
    listing,
  );
  const input = useRef<MessageInputHandle>(null);
  const { caret, setCaret, replace, emojiPicker } = useComposerText(
    draft,
    setDraft,
    input,
  );
  const editing = context?.kind === "edit";
  const draftMentions = NPUB_IN_DRAFT.test(draft);
  const { getMintIconUrl } = useMintIcons();
  const attachedListing = editing ? null : listing.attached;
  const mentionPicker = useMentionPicker({
    draft,
    caret,
    replace,
    ownNpub,
    attachListing: editing || blocked ? null : listing.attach,
    getNpubMessageContactInfo,
  });
  const { arm, progress } = useKeyboardRevealSync();
  // A failed send stays until it is retried or dropped, so nothing may replace it.
  const locked = busy || !!retryText || retryingFile;
  useImperativeHandle(locked ? null : ref, () => ({
    select: (kind, message) => {
      arm();
      input.current?.focus();
      select(kind, message);
    },
    react,
    deleteMessage,
  }));
  const nameOf = (key: Pubkey) =>
    key === me
      ? t("nearbyYou")
      : (people.find((person) => person.pubkey === key)?.name ??
        formatShortNpub(encodeNpub(key)));
  // Group messages come newest first.
  const lastEditable =
    blocked || locked || context?.kind === "edit"
      ? undefined
      : group.messages.find(
          (m) =>
            m.from === me &&
            !m.deleted &&
            !m.image &&
            m.renamedTo === null &&
            !parseSharedListingMessage(m.text),
        );
  const unknown = people.some((person) => !person.saved);
  const failure =
    problem &&
    t(problemCopy[problem]).replace("{names}", () =>
      failed.map(nameOf).join(", "),
    );
  const canAttach = !blocked && !busy && context?.kind !== "edit";
  const canSend =
    !busy &&
    !retryText &&
    !blocked &&
    (!context || !!target) &&
    (draft.trim() !== "" || files.length > 0 || attachedListing !== null) &&
    (context?.kind !== "edit" || draft.trim() !== context.message.text);
  const submit = () => {
    if (!canSend) return;
    void send().then((sent) => {
      if (sent) onSent();
    });
  };
  return (
    <Stack gap="$none" backgroundColor="$background">
      {blocked || unknown ? (
        <Stack paddingHorizontal="$lg" paddingBottom="$sm">
          <Text variant="caption" color="$warningText">
            {t(blocked ? "groupBlocked" : "groupUnknown")}
          </Text>
        </Stack>
      ) : null}
      <MessageComposerFrame
        headerOpenProgress={progress}
        header={
          problem ||
          files.length ||
          context ||
          attachedListing ||
          draftMentions ||
          emojiPicker ||
          mentionPicker ? (
            <>
              {failure && retryText ? (
                <Stack role="alert" testID="group-error">
                  <ReplyPreview
                    author={failure}
                    body={retryText}
                    dismiss={{ label: t("delete"), onPress: clearError }}
                  />
                </Stack>
              ) : failure ? (
                <Text
                  role="alert"
                  testID="group-error"
                  variant="caption"
                  color="$dangerText"
                >
                  {failure}
                </Text>
              ) : null}
              {retryAction ? (
                <Button
                  size="sm"
                  disabled={busy || blocked}
                  testID="group-retry"
                  onPress={retryAction}
                >
                  {t("onboardingRetry")}
                </Button>
              ) : null}
              {context ? (
                <ReplyPreview
                  author={
                    context.kind === "edit"
                      ? t("chatEditing")
                      : `${t("chatReplyingTo")} ${nameOf(context.message.from)}`
                  }
                  body={
                    target
                      ? groupMessageBody(target, t)
                      : t("chatReplyUnavailable")
                  }
                  dismiss={
                    retryingFile
                      ? undefined
                      : { label: t("close"), onPress: cancel }
                  }
                />
              ) : null}
              {attachedListing ? (
                <ReplyPreview
                  author={attachedListing.listing.title}
                  body={listingPriceText(attachedListing.listing)}
                  dismiss={{
                    label: t("chatListingRemove"),
                    onPress: listing.clear,
                  }}
                />
              ) : null}
              {files.length ? (
                <StagedAttachments
                  files={files}
                  add={picker.pick}
                  remove={removeFile}
                  disabled={blocked || busy}
                />
              ) : null}
              {draftMentions ? (
                <Stack paddingHorizontal="$sm">
                  <MessageEntityPreview
                    content={draft}
                    direction={null}
                    getCashuTokenMessageInfo={noToken}
                    getMintIconUrl={getMintIconUrl}
                    getNpubMessageContactInfo={getNpubMessageContactInfo}
                  />
                </Stack>
              ) : null}
              {emojiPicker}
              {mentionPicker}
            </>
          ) : null
        }
      >
        <Row alignItems="flex-end" gap="$sm">
          {!editing && !files.length ? (
            <IconButton
              icon="Images"
              variant="secondary"
              accessibilityLabel={t("chatImageAttach")}
              onPress={picker.pick}
              disabled={!canAttach}
            />
          ) : null}
          <Stack flex={1} minWidth={0}>
            <MessageInput
              ref={input}
              testID="group-input"
              value={draft}
              onCaretChange={setCaret}
              onChangeText={setDraft}
              placeholder={t("chatPlaceholder")}
              disabled={blocked}
              onPasteImages={
                canAttach
                  ? (picked) => attachments.add(picked.map(stageBrowserFile))
                  : undefined
              }
              onSubmit={submit}
              onEditLast={
                lastEditable &&
                (() => {
                  arm();
                  select("edit", lastEditable);
                })
              }
              onEscape={context ? cancel : undefined}
              trailing={
                <IconButton
                  icon="Send"
                  size="sm"
                  fullTouchTarget
                  variant="primary"
                  testID="group-send"
                  accessibilityLabel={
                    context?.kind === "edit" ? t("chatSaveAction") : t("send")
                  }
                  loading={busy}
                  disabled={!canSend}
                  onPress={submit}
                />
              }
            />
          </Stack>
        </Row>
      </MessageComposerFrame>
      {picker.sheet}
    </Stack>
  );
}

/** The group's name, which a save gives to every participant. */
function GroupRename({
  name,
  placeholder,
  disabled,
  delivery,
  nameOf,
}: {
  name: string;
  placeholder: string;
  disabled: boolean;
  delivery: ReturnType<typeof useGroupRename>;
  nameOf: (key: Pubkey) => string;
}) {
  const { t } = useTranslation();
  const { busy, error, retryName, rename, clearError } = delivery;
  const [draft, setDraft] = useState<string | null>(retryName ?? null);
  const problem = error ? (
    <Text
      role="alert"
      testID="group-rename-error"
      variant="caption"
      color="$dangerText"
    >
      {t(problemCopy[error.problem]).replace("{names}", () =>
        error.failed.map(nameOf).join(", "),
      )}
    </Text>
  ) : null;
  if (draft === null)
    return (
      <Stack gap="$sm">
        {problem}
        <Row gap="$sm" alignItems="center" justifyContent="space-between">
          <Text
            variant="title"
            flexShrink={1}
            numberOfLines={2}
            color={name ? "$colorStrong" : "$colorMuted"}
          >
            {name || placeholder}
          </Text>
          {disabled ? null : (
            <IconButton
              icon="Pencil"
              size="sm"
              variant="ghost"
              accessibilityLabel={t("groupRename")}
              testID="group-rename-edit"
              onPress={() => setDraft(name)}
            />
          )}
        </Row>
      </Stack>
    );
  const next = draft.trim();
  const invalid = isGroupPayment(next);
  const canSave =
    !disabled &&
    !busy &&
    !invalid &&
    !!next &&
    (next !== name || retryName === next);
  const save = async () => {
    if (
      canSave &&
      (await rename(
        next,
        t("groupRenamedMessage").replace("{name}", () => next),
      ))
    )
      setDraft(null);
  };
  return (
    <Stack gap="$sm">
      <TextField
        testID="group-name"
        label={t("groupName")}
        value={draft}
        placeholder={placeholder}
        onChangeText={setDraft}
        onSubmitEditing={() => void save()}
        error={invalid ? t("groupToken") : undefined}
        maxLength={80}
        autoFocus
        disabled={busy}
      />
      {problem}
      <Row gap="$sm">
        <Button
          flex={1}
          size="sm"
          variant="secondary"
          disabled={busy}
          onPress={() => {
            clearError();
            setDraft(null);
          }}
        >
          {t("cancel")}
        </Button>
        <Button
          flex={1}
          testID="group-rename"
          size="sm"
          disabled={!canSave}
          loading={busy}
          onPress={() => void save()}
        >
          {t(retryName === next ? "onboardingRetry" : "groupRename")}
        </Button>
      </Row>
    </Stack>
  );
}

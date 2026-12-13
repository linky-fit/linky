import {
  encodeNpub,
  MAX_GROUP_RECIPIENTS,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  groupId,
  isGroupPayment,
} from "@linky-fit/linky-core/lib/groupConversations";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  type GroupConversation,
  useGroupComposer,
  useGroupConversations,
} from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  formatChatDayLabel,
  normalizeLocale,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  AvatarGroup,
  Button,
  Chip,
  EmptyState,
  Icon,
  IconButton,
  ListRow,
  LoadingState,
  DaySeparator,
  MessageLink,
  MessageTimeReserve,
  type MessageInputHandle,
  ReplyPreview,
  useMessageLift,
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
  type VirtualListHandle,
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
import { useDerivedValue } from "react-native-reanimated";
import {
  formatChatTime,
  messageLayout,
  parseInlineEntities,
} from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { useCopyText } from "../contacts/clipboard";
import { useComposerText } from "./useComposerText";
import { useLocalReadCursor } from "./localReadCursor";
import { ChatBubble } from "./ChatBubble";
import {
  MessageMenuHost,
  type ChatMessageMenuHandle,
} from "./ChatMessageMenuHost";
import { useKeyboardRevealSync } from "../navigation/keyboardMotion";
import { AppScreen } from "../navigation/AppScreen";
import { ChatColumn, ChatScrollView } from "../navigation/keyboard";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, type RouteOf } from "../navigation/routes";

const contactsPath = routePath({ kind: "contacts" });

export function NewGroupScreen() {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  const { me, contacts, groups, start, nameOf } = useGroupConversations();
  const pictures = useNostrPictureByNpub();
  const [subject, setSubject] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Pubkey[]>([]);
  const query = search.trim().toLowerCase();
  const visible = contacts.filter(
    ({ name, npub }) =>
      name.toLowerCase().includes(query) || npub.includes(query),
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
  const { groups, me, nameOf, savedNpubOf, blocked } = useGroupConversations();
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
    return {
      pubkey,
      name: nameOf(pubkey),
      npub: savedNpub ?? encodeNpub(pubkey),
      uri: contactPictureUrl(savedNpub, pictures) ?? undefined,
      saved: !!savedNpub,
      blocked: blocked.has(pubkey),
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
  const { observe } = useLocalReadCursor(
    group.id,
    latest?.messageId,
    latest?.sentAt,
  );
  const { t, lang } = useTranslation();
  const [open, setOpen] = useState(false);
  const list = useRef<VirtualListHandle>(null);
  const names = people.map((person) => person.name).join(", ");
  const blocked = people.some((person) => person.blocked);
  const commands = useRef<GroupCommands>(null);
  const menu = useRef<ChatMessageMenuHandle>(null);
  const copy = useCopyText();
  const lift = useMessageLift();
  const menuShown = useDerivedValue(
    () => lift.active.get() && lift.progress.get() > 0,
  );
  const setFrameOffset = useCallback(
    (top: number) => lift.frameOffsetY.set(-top),
    [lift],
  );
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
          : `${author} · ${replied.deleted ? t("chatMessageDeleted") : replied.text}`;
    const time =
      showTime || message.edited
        ? formatChatTime(normalizeLocale(lang), message.sentAt) +
          (message.edited ? ` · ${t("chatEdited")}` : "")
        : "";
    const enabled = !preview && !message.deleted;
    const segments = parseInlineEntities(message.text).map((entity) =>
      entity.kind === "link"
        ? [
            <MessageLink key={entity.start} href={entity.url}>
              {entity.displayText}
            </MessageLink>,
            entity.trailingText,
          ]
        : entity.text,
    );
    const bubble = (
      <ChatBubble
        messageId={message.messageId}
        testID="chat-bubble"
        direction={message.from === me ? "outgoing" : "incoming"}
        groupPosition={groupPosition}
        time={time}
        plain={!quote && !message.deleted}
        textLabel={message.text}
        timeOverlay={!!quote && !!time}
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
      >
        {message.deleted ? (
          <Text color="$colorMuted" fontStyle="italic">
            {t("chatMessageDeleted")}
          </Text>
        ) : quote ? (
          <Text
            userSelect="text"
            {...(Platform.OS !== "web" && time
              ? { "aria-label": message.text }
              : {})}
          >
            {segments}
            {time ? <MessageTimeReserve label={time} withIcon={false} /> : null}
          </Text>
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
        {sender ? (
          <Row gap="$xs" alignItems="flex-end">
            <Stack width="$controlSm" gap="$none">
              {last ? (
                <Avatar size="sm" name={sender.name} uri={sender.uri} />
              ) : null}
            </Stack>
            <Stack flex={1} gap="$none" minWidth={0}>
              {first ? (
                <Text
                  variant="caption"
                  bold
                  color="$colorSubtle"
                  numberOfLines={1}
                  paddingTop="$sm"
                >
                  {sender.name}
                </Text>
              ) : null}
              {bubble}
            </Stack>
          </Row>
        ) : (
          bubble
        )}
      </Stack>
    );
  };
  return (
    <MessageMenuHost
      ref={menu}
      lift={lift}
      resolve={(id) => {
        const row = byId.get(id);
        if (!row || row.message.deleted) return null;
        const { message } = row;
        const outgoing = message.from === me;
        return {
          outgoing,
          preview: () => renderRow(row, true),
          actions: {
            canCopy: true,
            canDelete: outgoing && !blocked,
            canEdit: outgoing && !blocked,
            canReplyOrReact: !blocked,
            reactedWith: message.reactions
              .filter((r) => r.reactedByMe)
              .map((r) => r.emoji),
            onCopy: () => void copy(message.text),
            onDelete: () => commands.current?.deleteMessage(message),
            onEdit: () => commands.current?.select("edit", message),
            onReply: () => commands.current?.select("reply", message),
            onReact: (emoji) => commands.current?.react(message, emoji),
            fileActions: null,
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
            <AvatarGroup people={people} max={2} />
            <Text variant="title" flexShrink={1} numberOfLines={1}>
              {group.subject || names}
            </Text>
            <Icon name="ChevronDown" size="sm" color="$colorMuted" />
          </Pressable>
        }
      >
        <ChatColumn
          list={
            <VirtualList
              ref={list}
              testID="group-messages"
              data={rows}
              onViewableKeysChange={observe}
              inverted
              gutter="lg"
              gap="xxs"
              renderScrollComponent={(props) => (
                <ChatScrollView
                  {...props}
                  freeze={menuShown}
                  onContentInsetTopChange={
                    Platform.OS === "android" ? setFrameOffset : undefined
                  }
                />
              )}
              keyOf={({ message }) => message.messageId}
              empty={<EmptyState title={t("chatEmpty")} />}
              renderItem={renderRow}
            />
          }
          composer={
            <GroupComposer
              ref={commands}
              group={group}
              me={me}
              people={people}
              names={names}
              onParticipants={() => setOpen(true)}
              onSent={() => list.current?.scrollToStart({ animated: false })}
            />
          }
        />
        <Sheet
          open={open}
          onOpenChange={setOpen}
          title={t("groupParticipants")}
        >
          <ListRow
            title={t("nearbyYou")}
            description={
              <Text variant="caption" userSelect="text">
                {encodeNpub(me)}
              </Text>
            }
          />
          {people.map((person) => (
            <ListRow
              key={person.pubkey}
              leading={<Avatar name={person.name} uri={person.uri} />}
              title={person.name}
              description={
                <Stack gap="$xs">
                  {!person.saved ? (
                    <Text variant="caption" color="$warningText">
                      {t(person.blocked ? "blocked" : "contactsSearchNotSaved")}
                    </Text>
                  ) : null}
                  <Text variant="caption" color="$colorMuted" userSelect="text">
                    {person.npub}
                  </Text>
                </Stack>
              }
            />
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
  names,
  onParticipants,
  onSent,
}: {
  ref: Ref<GroupCommands>;
  group: GroupConversation;
  me: Pubkey;
  people: readonly Participant[];
  names: string;
  onParticipants: () => void;
  onSent: () => void;
}) {
  const { t } = useTranslation();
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
  } = useGroupComposer(group);
  const input = useRef<MessageInputHandle>(null);
  const { setCaret, emojiPicker } = useComposerText(draft, setDraft, input);
  const { arm, progress } = useKeyboardRevealSync();
  useImperativeHandle(ref, () => ({
    select: (kind, message) => {
      if (busy) return;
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
  const blocked = people.some((person) => person.blocked);
  const unknown = people.some((person) => !person.saved);
  const canSend =
    !busy &&
    !blocked &&
    (!context || !!target) &&
    draft.trim() !== "" &&
    (context?.kind !== "edit" || draft.trim() !== context.message.text);
  const submit = () => {
    if (!canSend) return;
    void send().then((sent) => {
      if (sent) onSent();
    });
  };
  return (
    <MessageComposerFrame
      headerOpenProgress={progress}
      header={
        <>
          <Pressable onPress={onParticipants} gap="$xs">
            <Icon name="Users" size="sm" color="$colorMuted" />
            <Text flexShrink={1} variant="caption" bold numberOfLines={1}>
              {t("groupTo").replace("{names}", () => names)}
            </Text>
            <Text variant="caption" color="$colorMuted">
              ({people.length})
            </Text>
          </Pressable>
          {blocked || unknown ? (
            <Text variant="caption" color="$warningText">
              {t(blocked ? "groupBlocked" : "groupUnknown")}
            </Text>
          ) : null}
          {!group.messages.some((message) => message.from === me) ? (
            <Text variant="caption" color="$colorMuted">
              {t("groupAudience")}
            </Text>
          ) : null}
          {problem ? (
            <Text
              role="alert"
              testID="group-error"
              variant="caption"
              color="$dangerText"
            >
              {t(problemCopy[problem]).replace("{names}", () =>
                failed.map(nameOf).join(", "),
              )}
            </Text>
          ) : null}
          {retryAction ? (
            <Button size="sm" disabled={busy || blocked} onPress={retryAction}>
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
              body={target?.text ?? t("chatReplyUnavailable")}
              dismiss={{ label: t("close"), onPress: cancel }}
            />
          ) : null}
          {emojiPicker}
        </>
      }
    >
      <MessageInput
        ref={input}
        testID="group-input"
        value={draft}
        onCaretChange={setCaret}
        onChangeText={setDraft}
        placeholder={t("chatPlaceholder")}
        disabled={blocked || busy}
        onSubmit={submit}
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
    </MessageComposerFrame>
  );
}

import {
  encodeNpub,
  MAX_GROUP_RECIPIENTS,
  type Pubkey,
} from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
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
import { groupConversationsEnabledAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import {
  formatContactMessageTimestamp,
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
  MessageBubble,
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
import { useRef, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { ChatColumn, ChatScrollView } from "../navigation/keyboard";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, type RouteOf } from "../navigation/routes";

const contactsPath = routePath({ kind: "contacts" });

export function NewGroupScreen() {
  return useAtomValue(groupConversationsEnabledAtom) ? (
    <GroupPicker />
  ) : (
    <Redirect href={contactsPath} />
  );
}

function GroupPicker() {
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

export function GroupConversationScreen() {
  return useAtomValue(groupConversationsEnabledAtom) ? (
    <GroupRoute />
  ) : (
    <Redirect href={contactsPath} />
  );
}

const idOf = (group: GroupConversation) => group.id;

function GroupRoute() {
  const { t } = useTranslation();
  const route = useRoute("groupConversation");
  const { groups, me, nameOf, contacts, blocked } = useGroupConversations();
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
    const saved = contacts.find((contact) => contact.pubkey === pubkey);
    return {
      pubkey,
      name: nameOf(pubkey),
      npub: encodeNpub(pubkey),
      uri: contactPictureUrl(saved?.npub, pictures) ?? undefined,
      saved: !!saved,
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
  const { t, lang } = useTranslation();
  const [open, setOpen] = useState(false);
  const list = useRef<VirtualListHandle>(null);
  const names = people.map((person) => person.name).join(", ");
  return (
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
            data={group.messages}
            inverted
            gutter="lg"
            gap="xxs"
            renderScrollComponent={(props) => <ChatScrollView {...props} />}
            keyOf={(message) => message.messageId}
            empty={<EmptyState title={t("chatEmpty")} />}
            renderItem={(message) => {
              const sender = people.find(
                (person) => person.pubkey === message.from,
              );
              return (
                <Stack gap="$none">
                  {sender ? (
                    <Row paddingTop="$sm" gap="$xs">
                      <Avatar size="sm" name={sender.name} uri={sender.uri} />
                      <Text
                        variant="caption"
                        bold
                        color="$colorSubtle"
                        numberOfLines={1}
                      >
                        {sender.name}
                      </Text>
                    </Row>
                  ) : null}
                  <MessageBubble
                    plain
                    direction={message.from === me ? "outgoing" : "incoming"}
                    time={formatContactMessageTimestamp(message.sentAt, lang)}
                  >
                    {message.text}
                  </MessageBubble>
                </Stack>
              );
            }}
          />
        }
        composer={
          <GroupComposer
            group={group}
            me={me}
            people={people}
            names={names}
            onParticipants={() => setOpen(true)}
            onSent={() => list.current?.scrollToStart({ animated: false })}
          />
        }
      />
      <Sheet open={open} onOpenChange={setOpen} title={t("groupParticipants")}>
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
  );
}

function GroupComposer({
  group,
  me,
  people,
  names,
  onParticipants,
  onSent,
}: {
  group: GroupConversation;
  me: Pubkey;
  people: readonly Participant[];
  names: string;
  onParticipants: () => void;
  onSent: () => void;
}) {
  const { t } = useTranslation();
  const { draft, setDraft, busy, send, problem, failed } =
    useGroupComposer(group);
  const nameOf = (key: Pubkey) =>
    key === me
      ? t("nearbyYou")
      : (people.find((person) => person.pubkey === key)?.name ??
        formatShortNpub(encodeNpub(key)));
  const blocked = people.some((person) => person.blocked);
  const unknown = people.some((person) => !person.saved);
  const canSend = !busy && !blocked && draft.trim() !== "";
  const submit = () => {
    if (!canSend) return;
    void send().then(onSent);
  };
  return (
    <MessageComposerFrame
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
        </>
      }
    >
      <MessageInput
        testID="group-input"
        value={draft}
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
            accessibilityLabel={t("send")}
            loading={busy}
            disabled={!canSend}
            onPress={submit}
          />
        }
      />
    </MessageComposerFrame>
  );
}

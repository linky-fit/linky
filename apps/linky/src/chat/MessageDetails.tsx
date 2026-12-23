import { SafetyButton } from "../contacts/Moderation";
import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { latestReactionByReactor } from "@linky-fit/linky-core/lib/chatReactions";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import {
  publicationKey,
  groupReceiptKey,
  directSeenRoute,
  type RelayResults,
} from "@linky-fit/linky-core/lib/messagePublications";
import {
  messagePublicationsAtom,
  messageSourcesAtom,
} from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  Divider,
  Icon,
  ListRow,
  Row,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useCopyText } from "../contacts/clipboard";

interface Recipient {
  name: string;
  uri?: string | undefined;
  pubkey: Pubkey | null;
  seen: boolean;
  author?: boolean;
}

export interface MessageDetailsData {
  id: RumorId | null;
  sentAt: number;
  edited: boolean;
  pending?: boolean;
  incoming?: boolean;
  group?: boolean;
  reactions?: readonly {
    /** Null until a reaction an older release stored gets its final id. */
    id: RumorId | null;
    emoji: string;
    reactorPubkey: string;
    createdAtSec: number;
  }[];
  recipients: readonly Recipient[];
}

function RelayList({
  title,
  result,
  pending,
}: {
  title: string;
  result: RelayResults | { via: string } | undefined;
  pending?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const published = result && !("via" in result) ? result : undefined;
  const relays =
    result && "via" in result ? [result.via] : (published?.accepted ?? []);
  const rejected = published?.rejected ?? [];
  return (
    <Stack gap="$xs">
      <Text variant="caption" color="$colorMuted">
        {title}
      </Text>
      {relays.map((relay, i) => {
        const ms = published?.acceptedInMs?.[i];
        return (
          <Row key={relay + i} gap="$sm" alignItems="center">
            <Text variant="caption" userSelect="text" flex={1} mono>
              {relay}
            </Text>
            {ms != null && (
              <Text variant="caption" mono>
                {ms} ms
              </Text>
            )}
          </Row>
        );
      })}
      {rejected.length > 0 && (
        <Text variant="caption" color="$warningText">
          {t("chatUnconfirmed")}
        </Text>
      )}
      {rejected.map((relay, i) => (
        <Text key={relay + i} variant="caption" mono userSelect="text">
          {relay}
        </Text>
      ))}
      {!relays.length && !rejected.length && (
        <Text variant="caption" color="$colorMuted">
          {t(pending ? "chatPendingShort" : "chatNoRelayHistory")}
        </Text>
      )}
    </Stack>
  );
}

export function MessageDetails({
  data,
  onClose,
}: {
  data: MessageDetailsData;
  onClose: () => void;
}) {
  const { t, lang } = useTranslation();
  const copy = useCopyText();
  const history = useAtomValue(messagePublicationsAtom);
  const sources = useAtomValue(messageSourcesAtom);
  const me = useAtomValue(currentPubkeyAtom);
  const {
    id,
    sentAt,
    recipients,
    incoming,
    group,
    reactions = [],
    pending,
    edited,
  } = data;
  const reactionBy = latestReactionByReactor(reactions);
  const mine = me ? reactionBy.get(me) : undefined;
  const you = t("nearbyYou");
  return (
    <Sheet
      open
      title={t("chatMessageDetails")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Stack gap="$md" testID="message-details">
        <Row gap="$sm" justifyContent="space-between">
          <Text variant="caption" color="$colorMuted" flexShrink={1}>
            {formatDateTime(sentAt * 1000, lang)}
          </Text>
          {!incoming && recipients.length > 1 ? (
            <Text variant="label">
              {t("chatRead")}{" "}
              {recipients.filter((person) => person.seen).length}/
              {recipients.length}
            </Text>
          ) : null}
        </Row>
        {edited && !incoming && (
          <Text variant="caption" color="$colorMuted">
            {t("chatOriginalDetails")}
          </Text>
        )}
        {recipients.map(({ name, uri, pubkey, seen, author }) => {
          const reaction = pubkey ? reactionBy.get(pubkey) : undefined;
          if (incoming && !author && !mine && !reaction) return null;
          const peer = group ? pubkey : null;
          const sent = (event: RumorId) => history[publicationKey(event, peer)];
          const received = (event: RumorId) =>
            me ? sources[publicationKey(event, me)] : undefined;
          const receipt = () => {
            if (!id || !me || !pubkey) return;
            if (incoming)
              return group
                ? history[groupReceiptKey(id, me, pubkey)]
                : directSeenRoute(history, me, pubkey, sentAt);
            return group
              ? sources[groupReceiptKey(id, pubkey, me)]
              : directSeenRoute(sources, pubkey, me, sentAt);
          };
          const route = author || seen ? receipt() : undefined;
          const toPeer = you + " → " + name;
          const fromPeer = name + " → " + you;
          return (
            <Stack key={pubkey ?? "peer"} gap="$sm" testID="message-recipient">
              <Divider />
              <Row gap="$sm" alignItems="center">
                <Avatar name={name} uri={uri} size="sm" />
                <Text variant="label" flex={1}>
                  {name}
                </Text>
                <SafetyButton compact peer={pubkey} onOpen={onClose} />
                {!incoming && (
                  <Row gap="$xs" alignItems="center">
                    {seen && <Icon name="CheckCheck" size="sm" />}
                    <Text
                      variant="caption"
                      color={seen ? "$color" : "$colorMuted"}
                    >
                      {t(seen ? "chatRead" : "chatNoReceipt")}
                    </Text>
                  </Row>
                )}
              </Row>
              {!incoming && (
                <RelayList
                  title={t("chatPublishedTo")}
                  result={id ? sent(id) : undefined}
                  pending={pending}
                />
              )}
              {author && (
                <RelayList
                  title={t("chatReceivedVia")}
                  result={id ? received(id) : undefined}
                />
              )}
              {(author || seen) &&
                (route ? (
                  <RelayList
                    title={
                      t("chatSeenReceipt") +
                      " · " +
                      (incoming ? toPeer : fromPeer)
                    }
                    result={route}
                  />
                ) : (
                  <Text variant="caption" color="$colorMuted">
                    {t("chatNoReceiptRoute")}
                  </Text>
                ))}
              {mine && (
                <RelayList
                  title={mine.emoji + " " + t("chatReaction") + " · " + toPeer}
                  result={mine.id ? sent(mine.id) : undefined}
                />
              )}
              {reaction && (
                <RelayList
                  title={
                    reaction.emoji + " " + t("chatReaction") + " · " + fromPeer
                  }
                  result={reaction.id ? received(reaction.id) : undefined}
                />
              )}
            </Stack>
          );
        })}
        {id && (
          <>
            <Divider />
            <ListRow
              icon="Copy"
              title={t("chatMessageId")}
              description={id}
              chevron={false}
              onPress={() => void copy(id)}
            />
          </>
        )}
      </Stack>
    </Sheet>
  );
}

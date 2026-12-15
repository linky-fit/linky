import {
  Amount,
  Avatar,
  AvatarGroup,
  Button,
  DaySeparator,
  Divider,
  Icon,
  IconButton,
  ListRow,
  MessageBubble,
  MessageComposerFrame,
  Pill,
  RichTextInput,
  Row,
  Stack,
  Text,
  TopBar,
} from "@linky-fit/ui";
import { useContext } from "react";
import { DemoLanguage } from "./language";
import { Arrive, DemoSheet, Tap } from "./flow";
import { mintReviewCues } from "./mintReviewCues";
import { noop } from "./noop";
import { avatarUri, type Person } from "./people";
import { useFlow } from "./playback";

const sender: Person = "Mia Novak";
const trustedBy: readonly Person[] = ["Jan Kral", "Eva Lind"];

// What the new mint publishes about itself, shown untranslated as the app does.
const mint = {
  url: "https://mint.example",
  name: "Sats Garden",
  description: "Small community Cashu mint for coffee and everyday splits.",
  version: "Nutshell 0.16.5",
  nuts: 14,
};

const copy = {
  en: {
    back: "Back",
    edit: "Edit",
    today: "Today",
    chatPlaceholder: "Message",
    chatImageAttach: "Add image or PDF",
    requestPayment: "Request",
    pay: "Pay",
    seen: "seen",
    ticket: "Grabbed the concert tickets, 2100 sat each",
    thanks: "Thanks, sending my share now",
    sentTime: "06:58 PM",
    tokenTime: "07:12 PM",
    reviewToken: "Review token",
    sentYou: `${sender} sent you`,
    amount: "2100",
    trustedBy: `Trusted by ${trustedBy.length} · ${trustedBy.join(", ")}`,
    stars: "★ 4.7",
    trust: "Trust this mint",
    alwaysSwap: "Always swap to default mint",
  },
  cs: {
    back: "Zpět",
    edit: "Upravit",
    today: "Dnes",
    chatPlaceholder: "Zpráva",
    chatImageAttach: "Přidat obrázek nebo PDF",
    requestPayment: "Požádat",
    pay: "Zaplatit",
    seen: "přečteno",
    ticket: "Mám lístky na koncert, 2100 sat za jeden",
    thanks: "Díky, posílám za svůj",
    sentTime: "18:58",
    tokenTime: "19:12",
    reviewToken: "Zkontrolovat token",
    sentYou: `Platba od ${sender}`,
    amount: "2100",
    trustedBy: `Důvěřuje ${trustedBy.length} · ${trustedBy.join(", ")}`,
    stars: "★ 4,7",
    trust: "Důvěřovat mintu",
    alwaysSwap: "Vždy převést do výchozího mintu",
  },
};

type Copy = (typeof copy)["en"];

function ChatTopBar({ t }: { t: Copy }) {
  return (
    <TopBar
      content={
        <Row gap="$sm" flexShrink={1}>
          <Avatar name={sender} uri={avatarUri(sender)} size="sm" />
          <Text variant="title" color="$colorStrong" numberOfLines={1}>
            {sender}
          </Text>
        </Row>
      }
      leading={
        <IconButton
          icon="ChevronLeft"
          size="sm"
          variant="ghost"
          accessibilityLabel={t.back}
          onPress={noop}
        />
      }
      trailing={
        <IconButton
          icon="Pencil"
          size="sm"
          accessibilityLabel={t.edit}
          onPress={noop}
        />
      }
    />
  );
}

function Composer({ t }: { t: Copy }) {
  return (
    <Stack paddingBottom="$xl">
      <MessageComposerFrame
        actions={
          <>
            <Button
              variant="secondary"
              icon="Request"
              borderRadius="$pill"
              flex={1}
              onPress={noop}
            >
              {t.requestPayment}
            </Button>
            <Button
              icon="HandCoins"
              borderRadius="$pill"
              flex={1}
              onPress={noop}
            >
              {t.pay}
            </Button>
          </>
        }
      >
        <RichTextInput
          placeholder={t.chatPlaceholder}
          empty
          trailing={
            <IconButton
              icon="Images"
              variant="secondary"
              size="sm"
              accessibilityLabel={t.chatImageAttach}
              onPress={noop}
            />
          }
        />
      </MessageComposerFrame>
    </Stack>
  );
}

function TokenMessage({ t, tap }: { t: Copy; tap: boolean }) {
  return (
    <MessageBubble
      direction="incoming"
      groupPosition="last"
      time={t.tokenTime}
      timeBelow
    >
      <Tap on={tap} alignItems="flex-start" gap="$xxs">
        <Text
          variant="heading"
          color="$colorStrong"
          fontVariant={["tabular-nums"]}
        >
          {t.amount}&nbsp;sat
        </Text>
        <Text variant="caption" color="$colorMuted" numberOfLines={1}>
          {t.reviewToken}
        </Text>
      </Tap>
    </MessageBubble>
  );
}

function MintDetails({ t }: { t: Copy }) {
  return (
    <Arrive>
      <Stack gap="$md">
        <Row flexWrap="wrap" gap="$sm" justifyContent="space-between">
          <Row gap="$sm" flexShrink={1}>
            <AvatarGroup
              people={trustedBy.map((name) => ({ name, uri: avatarUri(name) }))}
              max={3}
              size="xs"
            />
            <Text variant="caption" color="$colorMuted" flexShrink={1}>
              {t.trustedBy}
            </Text>
          </Row>
          <Row gap="$xs" minHeight="$controlSm" alignItems="center">
            <Text variant="label" color="$colorSubtle">
              {t.stars}
            </Text>
            <Text variant="caption" color="$colorMuted">
              · Nostr (18)
            </Text>
            <Icon name="Info" size="sm" color="$colorMuted" />
          </Row>
        </Row>
        <Text variant="label" fontWeight="$regular" color="$colorMuted">
          {mint.description}
        </Text>
        <Row gap="$sm" flexWrap="wrap">
          <Pill tone="neutral" label="sat" />
          <Pill tone="neutral" label={mint.version} />
          <Row
            alignItems="center"
            minHeight="$controlSm"
            paddingHorizontal="$md"
            backgroundColor="$accentSoft"
            borderRadius="$pill"
            gap="$xs"
          >
            <Text variant="label" color="$accentText">
              {mint.nuts} NUTs
            </Text>
            <Icon name="ChevronDown" size="sm" color="$accentText" />
          </Row>
        </Row>
      </Stack>
    </Arrive>
  );
}

function ReviewSheet({
  t,
  tapMint,
  expanded,
}: {
  t: Copy;
  tapMint: boolean;
  expanded: boolean;
}) {
  return (
    <DemoSheet gap="$md">
      <Stack gap="$sm" alignItems="center">
        <Row gap="$md" maxWidth="100%">
          <Avatar name={sender} uri={avatarUri(sender)} size="md" />
          <Text variant="body" flexShrink={1} numberOfLines={2}>
            {t.sentYou}
          </Text>
        </Row>
        <Amount size="md" value={t.amount} unit="sat" />
      </Stack>
      <Divider />
      <Stack gap="$md">
        <Tap on={tapMint}>
          <ListRow
            leading={<Avatar name={mint.name} size="md" />}
            title={<Text variant="label">{mint.name}</Text>}
            description={
              <Text variant="caption" color="$colorMuted">
                {mint.url}
              </Text>
            }
            expanded={expanded}
            chevron={false}
            trailing={
              <Icon
                name={expanded ? "ChevronUp" : "ChevronDown"}
                size="sm"
                color="$colorMuted"
              />
            }
            onPress={noop}
          />
        </Tap>
        {expanded ? <MintDetails t={t} /> : null}
      </Stack>
      <Button onPress={noop}>{t.trust}</Button>
      <Button variant="secondary" onPress={noop}>
        {t.alwaysSwap}
      </Button>
    </DemoSheet>
  );
}

export function MintReview() {
  const at = useFlow(mintReviewCues);
  const language = useContext(DemoLanguage);
  const t = copy[language];
  return (
    <Stack flex={1} position="relative">
      <ChatTopBar t={t} />
      <Stack
        flex={1}
        minHeight={0}
        overflow="hidden"
        justifyContent="flex-end"
        gap="$xxs"
        paddingHorizontal="$lg"
        paddingTop="$lg"
        paddingBottom="$md"
      >
        <DaySeparator label={t.today} />
        <MessageBubble
          direction="outgoing"
          groupPosition="single"
          time={t.sentTime}
          seenLabel={t.seen}
        >
          {t.ticket}
        </MessageBubble>
        <MessageBubble direction="incoming" groupPosition="first">
          {t.thanks}
        </MessageBubble>
        {at("arrive") ? (
          <Arrive>
            <TokenMessage t={t} tap={at("tapToken") && !at("review")} />
          </Arrive>
        ) : null}
      </Stack>
      <Composer t={t} />
      {at("review") ? (
        <ReviewSheet
          t={t}
          tapMint={at("tapMint") && !at("expanded")}
          expanded={at("expanded")}
        />
      ) : null}
    </Stack>
  );
}

import {
  Avatar,
  ContactRow,
  Icon,
  IconButton,
  Pill,
  Row,
  Stack,
  TabBar,
  Text,
  TopBar,
} from "@linky-fit/ui";
import { shadow, space } from "@linky-fit/ui/tokens";
import { useContext, type ReactNode } from "react";
import { mintIcon } from "./chat";
import { fill } from "./fill";
import { Arrive } from "./flow";
import { DemoLanguage } from "./language";
import { noop } from "./noop";
import { avatarUri, type Person } from "./people";
import { pinConversationCues } from "./pinConversationCues";
import { useFlow } from "./playback";

const riders: readonly Person[] = ["Tomas Berg", "Lena Fox", "Sam Ortiz"];

const copy = {
  en: {
    contacts: "Contacts",
    search: "Search and filter contacts",
    scan: "Scan",
    add: "Add",
    pin: "Pin",
    pinned: "Pinned",
    conversations: "Conversations",
    sections: "List",
    profile: "Profile",
    wallet: "Wallet",
    collaboration: "Collaboration",
    settings: "Settings",
    ride: "Saturday bike ride",
    route: "Tomas Berg: Mapped the river loop",
    routeTime: "05:20 PM",
    joined: "Lena Fox: Meet at 9 by the bridge?",
    joinedTime: "06:51 PM",
    mia: "Still on for coffee tomorrow?",
    ben: "Sent you the address",
    token: "2,100 sat",
    mom: "Mom",
    momText: "Coming over for Sunday lunch?",
    alex: "I'll pick it up on Monday",
    eva: "Got home safe, thanks again",
    times: ["06:42 PM", "05:57 PM", "02:30 PM", "11:05 AM", "12/13", "12/12"],
  },
  cs: {
    contacts: "Kontakty",
    search: "Hledat a filtrovat kontakty",
    scan: "Skenovat",
    add: "Přidat",
    pin: "Připnout",
    pinned: "Připnuté",
    conversations: "Konverzace",
    sections: "Seznam",
    profile: "Profil",
    wallet: "Peněženka",
    collaboration: "Spolupráce",
    settings: "Nastavení",
    ride: "Kolo v sobotu",
    route: "Tomas Berg: Mám trasu podél řeky",
    routeTime: "17:20",
    joined: "Lena Fox: Sraz v 9 u mostu?",
    joinedTime: "18:51",
    mia: "Platí zítra to kafe?",
    ben: "Poslal jsem ti adresu",
    token: "2 100 sat",
    mom: "Mamka",
    momText: "Přijdeš v neděli na oběd?",
    alex: "Vyzvednu to v pondělí",
    eva: "Dojela jsem v pohodě, díky",
    times: ["18:42", "17:57", "14:30", "11:05", "13. 12.", "12. 12."],
  },
};

type Copy = (typeof copy)["en"];

interface Direct {
  person: Person;
  name?: string;
  preview: string;
  direction: "in" | "out";
  /** The last message is a token of this amount, shown as its pill. */
  token?: boolean;
  unread?: boolean;
}

const directsOf = (t: Copy): readonly Direct[] => [
  { person: "Mia Novak", preview: t.mia, direction: "in", unread: true },
  { person: "Ben Ellis", preview: t.ben, direction: "out" },
  { person: "Sofia Lane", preview: "", direction: "in", token: true },
  { person: "Mom", name: t.mom, preview: t.momText, direction: "in" },
  { person: "Alex Rivers", preview: t.alex, direction: "out" },
  { person: "Eva Lind", preview: t.eva, direction: "in" },
];

function DirectRow({
  direct,
  time,
  t,
}: {
  direct: Direct;
  time: string;
  t: Copy;
}) {
  return (
    <ContactRow
      name={direct.name ?? direct.person}
      avatarUri={avatarUri(direct.person)}
      preview={
        <Row gap="$xs">
          <Icon
            name={
              direct.direction === "out" ? "ArrowUpRight" : "ArrowDownRight"
            }
            size="sm"
            color="$colorMuted"
          />
          {direct.token ? (
            <Pill
              size="sm"
              tone="accent"
              label={t.token}
              leading={<Avatar name="Mint" uri={mintIcon} size="xs" />}
            />
          ) : (
            <Text
              variant="caption"
              color="$colorMuted"
              numberOfLines={1}
              flexShrink={1}
            >
              {direct.preview}
            </Text>
          )}
        </Row>
      }
      time={time}
      unread={direct.unread}
      onPress={noop}
    />
  );
}

function GroupRow({ t, joined }: { t: Copy; joined: boolean }) {
  return (
    <ContactRow
      name={t.ride}
      avatarPeople={riders.map((name) => ({ name, uri: avatarUri(name) }))}
      preview={
        <Text variant="caption" color="$colorMuted" numberOfLines={1}>
          {joined ? t.joined : t.route}
        </Text>
      }
      time={joined ? t.joinedTime : t.routeTime}
      unread={joined}
      onPress={noop}
    />
  );
}

// SwipeRow's open width and tile gap; its row follows the pointer only, so the demo moves a copy of its layout.
const revealWidth = 88;
const tileGap = space.sm;

interface Swipe {
  travel: number;
  ms: number;
}

/** A row being swiped right onto its pin action, as `SwipeRow` lays it out, with the finger riding along. */
function PinSwipe({
  swipe,
  armed,
  touching,
  label,
  children,
}: {
  swipe: Swipe;
  armed: boolean;
  touching: boolean;
  label: string;
  children: ReactNode;
}) {
  const motion = `${swipe.ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
  const foreground = armed ? "$background" : "$accentText";
  return (
    <Stack position="relative" overflow="hidden" marginHorizontal={-space.md}>
      <div
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          display: "flex",
          width: Math.max(swipe.travel - tileGap, 0),
          transition: `width ${motion}`,
        }}
      >
        <Stack
          flex={1}
          flexDirection="row"
          alignItems="center"
          justifyContent={armed ? "flex-end" : "center"}
          overflow="hidden"
          borderRadius="$control"
          backgroundColor={armed ? "$accent" : "$accentSoft"}
        >
          <Stack
            width={revealWidth - tileGap}
            flexShrink={0}
            alignItems="center"
            gap="$xxs"
          >
            <Icon name="Pin" size="sm" color={foreground} />
            <Text variant="caption" color={foreground} numberOfLines={1}>
              {label}
            </Text>
          </Stack>
        </Stack>
      </div>
      <div
        style={{
          position: "relative",
          transform: `translateX(${swipe.travel}px)`,
          transition: `transform ${motion}`,
        }}
      >
        <Stack paddingHorizontal="$md">{children}</Stack>
        <Stack
          {...fill}
          justifyContent="center"
          paddingLeft="$huge"
          pointerEvents="none"
        >
          <Stack
            width="$controlLg"
            height="$controlLg"
            borderRadius="$pill"
            backgroundColor="$colorMuted"
            transition="fast"
            opacity={touching ? 0.5 : 0}
          />
        </Stack>
      </div>
    </Stack>
  );
}

function ContactsTabBar({ t }: { t: Copy }) {
  return (
    <Stack backgroundColor="$surface" paddingBottom="$xl">
      <TabBar
        accessibilityLabel={t.sections}
        value="contacts"
        onValueChange={noop}
        items={[
          {
            value: "profile",
            label: t.profile,
            leading: <Avatar name="Dave" uri={avatarUri("Dave")} size="xs" />,
          },
          { value: "contacts", label: t.contacts, icon: "Users" },
          { value: "wallet", label: t.wallet, icon: "Wallet" },
          { value: "collaboration", label: t.collaboration, icon: "Handshake" },
          { value: "settings", label: t.settings, icon: "Settings" },
        ]}
      />
    </Stack>
  );
}

const sectionTitle = (title: string) => (
  <Text eyebrow paddingTop="$md">
    {title}
  </Text>
);

/** Dave swipes the Saturday ride group right to pin it; it moves to Pinned above every other conversation, where Lena's reply lands. */
export function PinConversation() {
  const at = useFlow(pinConversationCues);
  const t = copy[useContext(DemoLanguage)];
  const swipe: Swipe = at("release")
    ? { travel: 0, ms: 380 }
    : at("pull")
      ? { travel: 180, ms: 450 }
      : at("drag")
        ? { travel: revealWidth + space.sm, ms: 500 }
        : { travel: 0, ms: 0 };
  const directs = directsOf(t);
  const row = (index: number) => {
    const direct = directs[index];
    return direct ? (
      <DirectRow
        key={direct.person}
        direct={direct}
        time={t.times[index] ?? ""}
        t={t}
      />
    ) : null;
  };
  return (
    <Stack flex={1} position="relative" backgroundColor="$background">
      <TopBar
        large
        title={t.contacts}
        leading={
          <IconButton
            icon="Search"
            size="sm"
            variant="ghost"
            accessibilityLabel={t.search}
            onPress={noop}
          />
        }
        trailing={
          <IconButton
            icon="ScanLine"
            size="sm"
            variant="ghost"
            accessibilityLabel={t.scan}
            onPress={noop}
          />
        }
      />
      <Stack
        flex={1}
        position="relative"
        overflow="hidden"
        paddingHorizontal="$xl"
        paddingTop="$sm"
      >
        {at("pinned") ? (
          <Arrive>
            {sectionTitle(t.pinned)}
            <GroupRow t={t} joined={at("message")} />
          </Arrive>
        ) : null}
        {sectionTitle(t.conversations)}
        {row(0)}
        {row(1)}
        {at("pinned") ? null : (
          <PinSwipe
            swipe={swipe}
            armed={at("armed") && !at("release")}
            touching={at("touch") && !at("release")}
            label={t.pin}
          >
            <GroupRow t={t} joined={false} />
          </PinSwipe>
        )}
        {directs.slice(2).map((_, index) => row(index + 2))}
        <Stack position="absolute" right="$xl" bottom="$xl">
          <IconButton
            icon="Plus"
            variant="primary"
            size="lg"
            boxShadow={shadow.raised}
            accessibilityLabel={t.add}
            onPress={noop}
          />
        </Stack>
      </Stack>
      <ContactsTabBar t={t} />
    </Stack>
  );
}

import { isPubkey, type Pubkey } from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import { requireOptionalNativeModule, type NativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { notificationFile } from "./notificationContextFile.native";
import { badgeCount, UnreadBadge } from "./unreadBadge";

declare class LinkyAppBadge extends NativeModule {
  setCount(count: number): Promise<boolean>;
}

const launcher =
  Platform.OS === "android"
    ? requireOptionalNativeModule<LinkyAppBadge>("LinkyAppBadge")
    : null;
const file = () => notificationFile("linky.unread-badge.json");
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(UnreadBadge));

function readBadge() {
  const stored = file();
  return stored?.exists ? Option.getOrNull(decode(stored.textSync())) : null;
}

async function dismissRead(previous: UnreadBadge, next: UnreadBadge) {
  const read = new Set(
    previous.peers.filter((peer) => !next.peers.includes(peer)),
  );
  if (!read.size) return;
  for (const {
    request,
  } of await Notifications.getPresentedNotificationsAsync()) {
    const data = request.content.data;
    if (
      data?.type === "nostr_inbox" &&
      data.recipientPubkey === previous.recipientPubkey &&
      isPubkey(data.senderPubkey) &&
      read.has(data.senderPubkey)
    ) {
      await Notifications.dismissNotificationAsync(request.identifier);
    }
  }
}

async function applyBadge(badge: UnreadBadge | null): Promise<void> {
  try {
    const stored = file();
    if (badge) {
      stored?.writeSync(JSON.stringify(badge));
    } else if (stored?.exists) stored.delete();
  } catch {
    // Background pushes can miss the snapshot without preventing a live update.
  }
  const count = badgeCount(badge);
  if (Platform.OS === "android")
    await launcher?.setCount(count).catch(() => false);
  else await Notifications.setBadgeCountAsync(count).catch(() => false);
}

// A push can arrive before the inbox catches up. Only compare live snapshots when dismissing notifications.
let lastLive: UnreadBadge | null = null;

export async function setAppBadge(badge: UnreadBadge | null): Promise<void> {
  const previous = lastLive;
  lastLive = badge;
  if (
    Platform.OS === "android" &&
    badge &&
    previous?.recipientPubkey === badge.recipientPubkey
  )
    void dismissRead(previous, badge).catch(() => undefined);
  await applyBadge(badge);
}

/** Only the running app has the full read state. A background push can add a new peer once. */
export async function addPushedPeer(recipient: Pubkey, sender: Pubkey) {
  const badge = readBadge();
  if (badge?.recipientPubkey !== recipient || badge.peers.includes(sender))
    return;
  await applyBadge({ ...badge, peers: [...badge.peers, sender] });
}

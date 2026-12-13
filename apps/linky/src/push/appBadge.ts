import { updateStoredBadge } from "../platform/unreadBadgeStorage.web";
import { badgeCount, type UnreadBadge } from "./unreadBadge";

export async function setAppBadge(badge: UnreadBadge | null): Promise<void> {
  const count = badgeCount(badge);
  if (window.linkyDesktop) {
    window.linkyDesktop.setBadge?.(count);
    return;
  }
  if (!navigator.setAppBadge) return;
  const display = count
    ? navigator.setAppBadge(count)
    : navigator.clearAppBadge?.();
  await Promise.allSettled([display, updateStoredBadge(() => badge)]);
}

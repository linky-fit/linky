import { NOTIFICATION_OPEN_HASH_PARAM } from "@linky-fit/linky-core/lib/notificationOpenTarget";

export const consumeNotificationOpenDetailFromHash = (): string | null => {
  if (typeof window === "undefined") return null;

  const rawHash = window.location.hash;
  const queryIndex = rawHash.indexOf("?");
  if (queryIndex < 0) return null;

  const baseHash = rawHash.slice(0, queryIndex) || "#contacts";
  const params = new URLSearchParams(rawHash.slice(queryIndex + 1));
  const detail = params.get(NOTIFICATION_OPEN_HASH_PARAM);
  if (!detail) return null;

  params.delete(NOTIFICATION_OPEN_HASH_PARAM);
  const nextQuery = params.toString();
  const nextHash = nextQuery ? `${baseHash}?${nextQuery}` : baseHash;
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}${nextHash}`,
  );

  return detail;
};

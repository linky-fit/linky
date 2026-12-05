import { parsePubkey } from "@linky-fit/linkstr";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { NearbyBanner } from "@linky-fit/ui";
import { memo } from "react";
import { useNearbyContact } from "../beacon/useBeacon";

const NEARBY_BANNER_KEYS = {
  nearby: "nearby",
  buy: "nearbyBuys",
  sell: "nearbySells",
} as const;

/** Edge to edge under the top bar while the peer's beacon is received. */
export const ChatNearbyBanner = memo(function ChatNearbyBanner({
  npub,
}: {
  readonly npub: string | null;
}) {
  const { t } = useTranslation();
  const state = useNearbyContact(npub ? parsePubkey(npub) : null);
  return state ? <NearbyBanner label={t(NEARBY_BANNER_KEYS[state])} /> : null;
});

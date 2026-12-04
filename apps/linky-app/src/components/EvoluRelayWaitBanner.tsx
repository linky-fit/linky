import { Stack, StatusLine } from "@linky-fit/ui";
import React from "react";
import { useAccountHydrated } from "@linky-fit/linky-core/react/useLinksync";
import { useDeferredOnlineReady } from "@linky-fit/linky/platform/useDeferredOnlineReady.web";
import type { Translate } from "@linky-fit/linky-core/i18n/index";

/** A normal launch hydrates well within this, so the banner does not flash. */
const SHOW_AFTER_MS = 3_000;

interface EvoluRelayWaitBannerProps {
  /** Sits inside the desktop layout's padding instead of spanning the window. */
  inset: boolean;
  t: Translate;
}

/** Says why no messages arrive: Nostr waits until an Evolu relay has delivered the account's data. */
export const EvoluRelayWaitBanner: React.FC<EvoluRelayWaitBannerProps> = ({
  inset,
  t,
}) => {
  const due = useDeferredOnlineReady({ delayMs: SHOW_AFTER_MS });
  const hydrated = useAccountHydrated();
  if (!due || hydrated) return null;

  const line = (
    <StatusLine busy rounded={inset} label={t("evoluRelayWaiting")} />
  );
  return inset ? (
    <Stack paddingHorizontal="$lg" paddingTop="$lg">
      {line}
    </Stack>
  ) : (
    line
  );
};

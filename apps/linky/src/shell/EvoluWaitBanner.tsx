import { useAccountHydrated } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Stack, StatusLine } from "@linky-fit/ui";
import { Suspense } from "react";
import { useBootStatus } from "../bootStatus";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";

/** A normal launch hydrates well within this, so the banner does not flash. */
const SHOW_AFTER_MS = 3_000;

/**
 * The Vite app's Evolu wait status below a screen's top bar: a restored
 * account's messages wait until an Evolu relay has delivered its data.
 * `inset` keeps it inside the wide layout's padding.
 */
export function EvoluWaitBanner({ inset }: { readonly inset: boolean }) {
  const status = useBootStatus();
  if (status._tag !== "Booted" || !status.booted.awaitingHydration) return null;
  return (
    <Suspense fallback={null}>
      <WaitLine inset={inset} />
    </Suspense>
  );
}

function WaitLine({ inset }: { readonly inset: boolean }) {
  const { t } = useTranslation();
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
}

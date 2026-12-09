import type { LinkyStore } from "@linky-fit/linksync";
import { useHydrated } from "@linky-fit/linksync/react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { Stack, StatusLine } from "@linky-fit/ui";
import { AsyncResult } from "effect/reactivity";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";

/** A normal launch hydrates well within this, so the banner does not flash. */
const SHOW_AFTER_MS = 3_000;

/**
 * The Vite app's Evolu wait status below a screen's top bar: messages wait
 * until an Evolu relay has delivered the account's data on this launch.
 * `inset` keeps it inside the wide layout's padding.
 */
export function EvoluWaitBanner({ inset }: { readonly inset: boolean }) {
  const store = useAtomValue(linkyStoreAtom);
  return AsyncResult.isSuccess(store) ? (
    <WaitLine store={store.value} inset={inset} />
  ) : null;
}

function WaitLine({
  store,
  inset,
}: {
  readonly store: LinkyStore;
  readonly inset: boolean;
}) {
  const { t } = useTranslation();
  const due = useDeferredOnlineReady({ delayMs: SHOW_AFTER_MS });
  const hydrated = useHydrated(store);
  useDiagnosticsState("ui.evoluWaitBanner", {
    shown: due && !hydrated,
    hydrated,
  });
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

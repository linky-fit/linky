import { useHydrated } from "@linky-fit/linksync/react";
import { useAtomSuspense } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { Screen, Spinner, Stack, Text } from "@linky-fit/ui";
import type { ReactNode } from "react";
import { SignOutButton } from "./SignOutButton";
import { useDiagnosticsState } from "./diagnostics/useDiagnosticsState";

/**
 * A restored account waiting for its data; the spinner is native-driven, so
 * it turns while JS is busy. Logging out abandons a restore that never ends.
 */
export function HydrationScreen() {
  const { t } = useTranslation();
  return (
    <Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <Spinner size="lg" accessibilityLabel={t("evoluSyncing")} />
      <Stack gap="$xs" maxWidth="$sheetWidth">
        <Text variant="title" textAlign="center">
          {t("evoluSyncing")}
        </Text>
        <Text color="$colorMuted" textAlign="center">
          {t("evoluRelayWaiting")}
        </Text>
      </Stack>
      <SignOutButton />
    </Screen>
  );
}

/** Renders `children` once the session's store reports its first hydration. */
export function StoreHydration({ children }: { readonly children: ReactNode }) {
  const store = useAtomSuspense(linkyStoreAtom).value;
  const hydrated = useHydrated(store);
  useDiagnosticsState("ui.hydrationGate", { hydrated });
  return hydrated ? children : <HydrationScreen />;
}

import { useHydrated } from "@linky-fit/linksync/react";
import { RegistryContext, useAtomSuspense } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Button, Screen, Spinner, Stack, Text } from "@linky-fit/ui";
import { Suspense, useContext, useState, type ReactNode } from "react";
import { useDiagnosticsState } from "./diagnostics/useDiagnosticsState";
import { signOut } from "./signOut";

function HydrationScreen() {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      <Stack gap="$xs">
        <Button
          variant="secondary"
          loading={signingOut}
          onPress={() => {
            setSigningOut(true);
            setError(null);
            signOut(registry).catch((cause: unknown) => {
              setSigningOut(false);
              setError(getUnknownErrorMessage(cause, "unknown"));
            });
          }}
        >
          {t("logout")}
        </Button>
        {error !== null ? (
          <Text color="$dangerText">{`${t("errorPrefix")}: ${error}`}</Text>
        ) : null}
      </Stack>
    </Screen>
  );
}

function StoreHydration({ children }: { readonly children: ReactNode }) {
  const hydrated = useHydrated(useAtomSuspense(linkyStoreAtom).value);
  useDiagnosticsState("ui.hydrationGate", { hydrated });
  return hydrated ? children : <HydrationScreen />;
}

export function HydrationGate({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  if (!active) return children;
  return (
    <Suspense fallback={<HydrationScreen />}>
      <StoreHydration>{children}</StoreHydration>
    </Suspense>
  );
}

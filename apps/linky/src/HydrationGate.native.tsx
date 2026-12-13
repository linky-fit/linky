import { useHydrated } from "@linky-fit/linksync/react";
import { RegistryContext, useAtomSuspense } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Suspense, useContext, useState, type ReactNode } from "react";
import { useDiagnosticsState } from "./diagnostics/diagnostics";
import { signOut } from "./signOut";
function HydrationScreen() {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <UI.Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <UI.Spinner size="lg" accessibilityLabel={t("evoluSyncing")} />
      <UI.Stack gap="$xs" maxWidth="$sheetWidth">
        <UI.Text variant="title" textAlign="center">
          {t("evoluSyncing")}
        </UI.Text>
        <UI.Text color="$colorMuted" textAlign="center">
          {t("evoluRelayWaiting")}
        </UI.Text>
      </UI.Stack>
      <UI.Stack gap="$xs">
        <UI.Button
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
        </UI.Button>
        {error !== null ? (
          <UI.Text color="$dangerText">{`${t("errorPrefix")}: ${error}`}</UI.Text>
        ) : null}
      </UI.Stack>
    </UI.Screen>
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

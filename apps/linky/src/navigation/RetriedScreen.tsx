import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, EmptyState, LoadingState, Screen } from "@linky-fit/ui";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useRetryOnReconnect } from "../files/useRetryOnReconnect";
import { applyPwaUpdate } from "../platform/pwaUpdate.web";
import { AppScreen } from "./AppScreen";
import { destinationKinds, routeFromParams, routes } from "./routes";
import { failedScriptUrl, isGone, type MissedScreen } from "./screenDownload";

type State =
  | { readonly _tag: "Loading" | "Failed" | "Outdated" }
  | { readonly _tag: "Broken"; readonly error: unknown }
  | { readonly _tag: "Loaded"; readonly Loaded: ComponentType<object> };

const initialState = (Loaded: ComponentType<object> | null): State =>
  Loaded ? { _tag: "Loaded", Loaded } : { _tag: "Loading" };

/** A screen that failed to download. It loads again as it opens, on a tap and once the device is back online; a loaded one shows at once on later visits. */
export function RetriedScreen({
  screen,
  props,
}: {
  readonly screen: MissedScreen;
  readonly props: object;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState(() => initialState(screen.loaded()));
  const [attempt, setAttempt] = useState(1);
  useEffect(() => {
    if (screen.loaded()) return;
    let cancelled = false;
    const update = (next: State) => {
      if (!cancelled) setState(next);
    };
    const payload = { screen: screen.pattern, attempt };
    const onFailure = async (error: unknown) => {
      const url = failedScriptUrl(error);
      if (url === null) {
        update({ _tag: "Broken", error });
        return;
      }
      reportAppLog({
        tag: "navigation.screenLoadFailed",
        summary: `${screen.pattern} could not be downloaded`,
        payload,
      });
      update({ _tag: "Failed" });
      if (!(await isGone(url))) return;
      reportAppLog({
        tag: "navigation.screenOutdated",
        summary: `${screen.pattern} is no longer on the server`,
        payload,
      });
      update({ _tag: "Outdated" });
    };
    void screen.load().then((Loaded) => {
      reportAppLog({
        tag: "navigation.screenLoadRecovered",
        summary: `${screen.pattern} loaded after its download had failed`,
        payload,
      });
      update({ _tag: "Loaded", Loaded });
    }, onFailure);
    return () => {
      cancelled = true;
    };
  }, [attempt, screen]);
  const retry = () => {
    setState(initialState(screen.loaded()));
    setAttempt(attempt + 1);
  };

  if (state._tag === "Broken") throw state.error;
  if (state._tag === "Loaded") return <state.Loaded {...props} />;
  return (
    <ScreenFrame pattern={screen.pattern}>
      {state._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <LoadFailed outdated={state._tag === "Outdated"} onRetry={retry} />
      )}
    </ScreenFrame>
  );
}

function LoadFailed({
  outdated,
  onRetry,
}: {
  readonly outdated: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  useRetryOnReconnect(onRetry);
  return (
    <EmptyState
      icon="RefreshCcw"
      title={t("screenLoadFailedTitle")}
      description={t(outdated ? "screenOutdatedBody" : "screenLoadFailedBody")}
      action={
        <Button onPress={outdated ? () => void applyPwaUpdate() : onRetry}>
          {t(outdated ? "reloadApp" : "onboardingRetry")}
        </Button>
      }
    />
  );
}

/** The missing screen's own title and back; onboarding and layouts are no destination and get a plain back button. */
function ScreenFrame({
  pattern,
  children,
}: {
  readonly pattern: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const params = useLocalSearchParams();
  const kind = destinationKinds.find((k) => routes[k].pattern === pattern);
  const route = kind === undefined ? null : routeFromParams(kind, params);
  if (route) return <AppScreen route={route}>{children}</AppScreen>;
  return (
    <Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      {children}
      {router.canGoBack() ? (
        <Button variant="ghost" onPress={() => router.back()}>
          {t("back")}
        </Button>
      ) : null}
    </Screen>
  );
}

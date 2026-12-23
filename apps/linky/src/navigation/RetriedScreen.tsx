import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, EmptyState, LoadingState, Screen } from "@linky-fit/ui";
import { router, useLocalSearchParams } from "expo-router";
import {
  useEffect,
  useState,
  type ComponentType,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useRetryOnReconnect } from "../files/useRetryOnReconnect";
import { applyPwaUpdate } from "../platform/pwaUpdate.web";
import { AppScreen } from "./AppScreen";
import {
  destinationKinds,
  patternOfRouteFile,
  routeFromParams,
  routes,
} from "./routes";
import { failedScriptUrl, isGone, type MissedScreen } from "./screenDownload";

type LoaderState =
  | { readonly _tag: "Loading" | "Failed" | "Outdated" }
  | { readonly _tag: "Broken"; readonly error: unknown };

type LoadedScreen = ComponentType<object> | null;

/** A screen that failed to download: its loader until a load succeeds, then the screen itself, at once on later visits. */
export function RetriedScreen({
  screen,
  props,
}: {
  readonly screen: MissedScreen;
  readonly props: object;
}) {
  const [Loaded, setLoaded] = useState<LoadedScreen>(() => screen.loaded());
  return Loaded ? (
    <Loaded {...props} />
  ) : (
    <ScreenLoader screen={screen} setLoaded={setLoaded} />
  );
}

/** Loads the screen again as it opens, on a tap and once the device is back online. */
function ScreenLoader({
  screen,
  setLoaded,
}: {
  readonly screen: MissedScreen;
  readonly setLoaded: Dispatch<SetStateAction<LoadedScreen>>;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<LoaderState>({ _tag: "Loading" });
  const [attempt, setAttempt] = useState(1);
  const pattern = patternOfRouteFile(screen.file);
  useEffect(() => {
    let cancelled = false;
    const update = (next: LoaderState) => {
      if (!cancelled) setState(next);
    };
    const payload = { screen: pattern, attempt };
    const onFailure = async (error: unknown) => {
      const url = failedScriptUrl(error);
      if (url === null) {
        update({ _tag: "Broken", error });
        return;
      }
      reportAppLog({
        tag: "navigation.screenLoadFailed",
        summary: `${pattern} could not be downloaded`,
        payload,
      });
      update({ _tag: "Failed" });
      if (!(await isGone(url))) return;
      reportAppLog({
        tag: "navigation.screenOutdated",
        summary: `${pattern} is no longer on the server`,
        payload,
      });
      update({ _tag: "Outdated" });
    };
    void screen.load().then((Loaded) => {
      reportAppLog({
        tag: "navigation.screenLoadRecovered",
        summary: `${pattern} loaded after its download had failed`,
        payload,
      });
      setLoaded(() => Loaded);
    }, onFailure);
    return () => {
      cancelled = true;
    };
  }, [attempt, pattern, screen, setLoaded]);
  const retry = () => {
    setState({ _tag: "Loading" });
    setAttempt(attempt + 1);
  };

  if (state._tag === "Broken") throw state.error;
  return (
    <ScreenFrame pattern={pattern}>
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

import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, EmptyState, LoadingState, Screen } from "@linky-fit/ui";
import { router, useLocalSearchParams } from "expo-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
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

interface RouteModule {
  readonly default: ComponentType<object>;
}
type RouteLoad = RouteModule | Promise<RouteModule>;

/** The part of Metro's `require.context` over `app/` that expo-router reads. */
interface RouteFiles {
  (file: string): RouteLoad & { readonly _result?: RouteLoad };
  keys(): string[];
}

/** It holds the providers the notice needs, and nothing of the app shows before it. */
const ROOT_LAYOUT = "./_layout.tsx";

/** The script a failed download names; null for any other error, such as a screen that throws while it loads. */
const failedScriptUrl = (error: unknown): string | null =>
  error instanceof Error &&
  error.name === "AsyncRequireError" &&
  "request" in error &&
  typeof error.request === "string"
    ? error.request
    : null;

/** Whether the server no longer has the script, as after a deployment. */
const isGone = (url: string): Promise<boolean> =>
  fetch(url, { method: "HEAD", cache: "no-store" }).then(
    ({ status }) => status === 404,
    () => false,
  );

/**
 * React keeps a lazy screen's failed load for good, so a screen that fails to
 * download loads as one that says so and tries again.
 */
export const withScreenRetry = <F extends RouteFiles>(files: F) =>
  Object.assign((file: string): RouteLoad => {
    const load = () => {
      const loading = files(file);
      return loading._result ?? loading;
    };
    const loading = load();
    if (file === ROOT_LAYOUT || !(loading instanceof Promise)) return loading;
    return loading.catch((error: unknown) => {
      if (failedScriptUrl(error) === null) throw error;
      return { default: retriedScreen(patternOfRouteFile(file), load) };
    });
  }, files);

const retriedScreen = (pattern: string, load: () => RouteLoad) => {
  let screen: ComponentType<object> | null = null;
  return function RetriedScreen(props: object) {
    const [Loaded, setLoaded] = useState(() => screen);
    const onLoad = useCallback((module: RouteModule) => {
      screen = module.default;
      setLoaded(() => screen);
    }, []);
    return Loaded ? (
      <Loaded {...props} />
    ) : (
      <ScreenLoader pattern={pattern} load={load} onLoad={onLoad} />
    );
  };
};

type LoaderState =
  | { readonly _tag: "Loading" | "Failed" | "Outdated" }
  | { readonly _tag: "Broken"; readonly error: unknown };

/** Loads a screen again as it opens, on a tap and once the device is back online. */
function ScreenLoader({
  pattern,
  load,
  onLoad,
}: {
  readonly pattern: string;
  readonly load: () => RouteLoad;
  readonly onLoad: (module: RouteModule) => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<LoaderState>({ _tag: "Loading" });
  const attempts = useRef(0);
  const retry = useCallback(async () => {
    const attempt = ++attempts.current;
    const payload = { screen: pattern, attempt };
    setState({ _tag: "Loading" });
    try {
      const module = await load();
      reportAppLog({
        tag: "navigation.screenLoadRecovered",
        summary: `${pattern} loaded after its download had failed`,
        payload,
      });
      onLoad(module);
    } catch (error) {
      const url = failedScriptUrl(error);
      if (url === null) {
        setState({ _tag: "Broken", error });
        return;
      }
      reportAppLog({
        tag: "navigation.screenLoadFailed",
        summary: `${pattern} could not be downloaded`,
        payload,
      });
      setState({ _tag: "Failed" });
      if (!(await isGone(url))) return;
      reportAppLog({
        tag: "navigation.screenOutdated",
        summary: `${pattern} is no longer on the server`,
        payload,
      });
      setState({ _tag: "Outdated" });
    }
  }, [load, onLoad, pattern]);
  useEffect(() => void retry(), [retry]);
  useRetryOnReconnect(() => void retry());

  if (state._tag === "Broken") throw state.error;
  const outdated = state._tag === "Outdated";
  return (
    <ScreenFrame pattern={pattern}>
      {state._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <EmptyState
          icon="RefreshCcw"
          title={t("screenLoadFailedTitle")}
          description={t(
            outdated ? "screenOutdatedBody" : "screenLoadFailedBody",
          )}
          action={
            <Button
              onPress={() => void (outdated ? applyPwaUpdate() : retry())}
            >
              {t(outdated ? "reloadApp" : "onboardingRetry")}
            </Button>
          }
        />
      )}
    </ScreenFrame>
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

import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import {
  router,
  useLocalSearchParams,
  useNavigationContainerRef,
  usePathname,
  useRootNavigationState,
} from "expo-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { deviceSaltAtom } from "./deviceSalt";
import {
  destinationKinds,
  isTab,
  paramId,
  pathOf,
  routeFromParams,
  routeOfPath,
  routePath,
  upOf,
  type Destination,
  type DestinationKind,
  type ParamName,
  type ParamsOf,
  type Route,
  type RouteOf,
  type RouteParams,
  type TabKind,
  routes,
} from "./routes";
import { resolveSaltedId, type SaltedIdResolution } from "./saltedId";

interface StackRoute {
  readonly name: string;
  readonly params?: object | undefined;
  readonly state?:
    | {
        readonly index?: number;
        readonly routes?: ReadonlyArray<StackRoute>;
      }
    | undefined;
}

const appStackOf = (
  root: { readonly routes?: ReadonlyArray<StackRoute> } | undefined,
): ReadonlyArray<StackRoute> =>
  root?.routes?.[0]?.state?.routes?.find((route) => route.name === "(app)")
    ?.state?.routes ?? [];

/** The signed-in stack's screens, bottom first. */
const useAppStack = (): ReadonlyArray<StackRoute> =>
  appStackOf(useRootNavigationState());

/** The path a stacked screen shows; null for the tabs. */
const stackRoutePath = ({ name, params = {} }: StackRoute): string | null => {
  const kind = destinationKinds.find((k) => routes[k].pattern === `/${name}`);
  const raw = Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const route = kind === undefined ? null : routeFromParams(kind, raw);
  return route && routePath(route);
};

/** A push expo-router queued and applies on a later render, over the screen that was on top; dropped once applied. */
interface QueuedPush {
  readonly path: string;
  readonly over: string | null | undefined;
  readonly atMs: number;
}
const QUEUED_PUSH_MS = 1000;

/**
 * `push` opens a destination above the current screen, `pushRoute` a route
 * already salted, `reach` goes back to it when it is the screen below; `replace` swaps the current screen for one, e.g. a form for
 * what it saved. None leaves the same screen twice in a row: a push of the
 * screen on top, or of the one a push just queued, does nothing, and a
 * replace with the screen below goes back to it.
 */
export const useNavigate = () => {
  const salt = useAtomValue(deviceSaltAtom);
  const navRef = useNavigationContainerRef();
  const queuedPush = useRef<QueuedPush | null>(null);
  const unsubState = useRef<(() => void) | null>(null);
  useEffect(() => () => unsubState.current?.(), []);
  return useMemo(() => {
    const readStackPaths = () =>
      appStackOf(navRef.getRootState()).map(stackRoutePath);
    const pushPath = (path: string) => {
      const top = readStackPaths().at(-1);
      const queued = queuedPush.current;
      const pending =
        queued !== null &&
        queued.over === top &&
        Date.now() - queued.atMs < QUEUED_PUSH_MS
          ? queued.path
          : null;
      if (path === top || path === pending) return;
      queuedPush.current = { path, over: top, atMs: Date.now() };
      // Clear the queued-push guard once expo-router applies it without subscribing callers to every navigation render.
      if (unsubState.current === null) {
        unsubState.current = navRef.addListener("state", () => {
          const currentTop = readStackPaths().at(-1);
          if (queuedPush.current?.path === currentTop) {
            queuedPush.current = null;
            unsubState.current?.();
            unsubState.current = null;
          }
        });
      }
      router.push(path);
    };
    return {
      push: (destination: Destination) => pushPath(pathOf(destination, salt)),
      pushRoute: (route: Route) => pushPath(routePath(route)),
      /** Opens a destination, going back to it when it is the screen below. */
      reach: (destination: Destination) => {
        const path = pathOf(destination, salt);
        if (path === readStackPaths().at(-2)) router.back();
        else pushPath(path);
      },
      replace: (destination: Destination) => {
        const path = pathOf(destination, salt);
        if (path === readStackPaths().at(-2)) router.back();
        else router.replace(path);
      },
      openTab: (kind: TabKind) =>
        openTab(kind, appStackOf(navRef.getRootState())[0]?.name === "(tabs)"),
    };
  }, [navRef, salt]);
};

/**
 * Shows a main section's root, unwinding any screens above the tabs; without
 * tabs at the bottom, as after a cold start on a deep link, the screen left
 * there gives way to it.
 */
export const openTab = (kind: TabKind, tabsAtBottom: boolean): void => {
  const startedAt = getInspectorEmissionEnabled() ? performance.now() : null;
  const path = routePath({ kind });
  if (router.canDismiss()) router.dismissAll();
  if (tabsAtBottom) router.navigate(path);
  else router.replace(path);
  if (startedAt !== null && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      const commitMs = Math.round(performance.now() - startedAt);
      requestAnimationFrame(() => {
        const paintMs = Math.round(performance.now() - startedAt);
        reportAppLog({
          tag: "perf.tabSwitch",
          summary: `Tab -> ${kind} settled in ${paintMs} ms (commit ${commitMs} ms)`,
          payload: { to: kind, tabsAtBottom, commitMs, paintMs },
        });
      });
    });
  }
};

/** Whether the tabs are the signed-in stack's bottom screen, which a cold start on a deep link leaves out. */
export const useTabsAtBottom = (): boolean =>
  useAppStack()[0]?.name === "(tabs)";

/**
 * Back from `from` opens the screen one level up, `up` when given, whatever
 * led to `from`: down the stack when that screen is in it, else in place of
 * `from`. Null `up` leaves the screen as it is.
 */
export const useGoBack = () => {
  const navRef = useNavigationContainerRef();
  return useCallback(
    (from: Route, up: Route | null = upOf(from)): void => {
      if (up === null) return;
      const stack = appStackOf(navRef.getRootState());
      const previous = stack.at(-2);
      if (
        (from.kind === "contactEdit" ||
          from.kind === "contactNew" ||
          from.kind === "contact") &&
        previous &&
        stackRoutePath(previous) === routePath({ kind: "settingsContacts" })
      ) {
        router.back();
        return;
      }
      if (isTab(up.kind)) {
        openTab(up.kind, stack[0]?.name === "(tabs)");
        return;
      }
      const path = routePath(up);
      const below = stack.map(stackRoutePath).lastIndexOf(path);
      if (below === -1) router.replace(path);
      else router.dismiss(stack.length - 1 - below);
    },
    [navRef],
  );
};

/** The route a screen of `kind` shows, from its route params; null when they name none. */
export const useRoute = <K extends DestinationKind>(
  kind: K,
): RouteOf<K> | null => routeFromParams(kind, useLocalSearchParams());

/** The route on screen, from the current path. */
export const useCurrentRoute = (): Route | null => routeOfPath(usePathname());

const activeRouteFromState = (
  state:
    | {
        readonly index?: number;
        readonly routes?: ReadonlyArray<StackRoute>;
      }
    | undefined,
): Route | null => {
  const stack = appStackOf(state);
  const top = stack.at(-1);
  if (!top) return null;
  if (top.name === "(tabs)") {
    const tabRoutes = top.state?.routes;
    const tabIndex = top.state?.index ?? 0;
    const tab = tabRoutes?.[tabIndex];
    return tab ? routeOfPath(`/${tab.name}`) : null;
  }
  const path = stackRoutePath(top);
  return path ? routeOfPath(path) : null;
};

/** Reads the current route on demand without subscribing the caller to navigation renders. */
export const useReadCurrentRoute = (): (() => Route | null) => {
  const navRef = useNavigationContainerRef();
  return useCallback(
    () => activeRouteFromState(navRef.getRootState()),
    [navRef],
  );
};

/**
 * The item of the device's `items` that the screen's `name` param names;
 * `items` is null while still loading. A `valueOf` defined outside the
 * component keeps this to one search per list.
 */
export const useRouteItem = <
  K extends DestinationKind,
  N extends ParamName<K>,
  A,
>(
  kind: K,
  name: N,
  items: ReadonlyArray<A> | null,
  valueOf: (item: A) => ParamsOf<K>[N],
): SaltedIdResolution<A> => {
  const route: RouteParams<K> | null = useRoute(kind);
  const id = route && route[name];
  const salt = useAtomValue(deviceSaltAtom);
  return useMemo(
    () =>
      id === null
        ? { _tag: "NotFound" }
        : resolveSaltedId(id, items, (item) =>
            paramId(kind, name, valueOf(item), salt),
          ),
    [id, items, kind, name, valueOf, salt],
  );
};

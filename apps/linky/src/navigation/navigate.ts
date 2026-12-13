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
  paramId,
  pathOf,
  resolveSaltedId,
  routeFromParams,
  routeOfPath,
  routePath,
  routes,
  saltedIndex,
  upOf,
  type Destination,
  type DestinationKind,
  type ParamName,
  type ParamsOf,
  type Route,
  type RouteOf,
  type RouteParams,
  type SaltedIdResolution,
  type TabKind,
} from "./routes";

interface StackRoute {
  readonly name: string;
  readonly params?: object | undefined;
  readonly state?:
    | { readonly index?: number; readonly routes?: ReadonlyArray<StackRoute> }
    | undefined;
}

const appStackOf = (
  root: { readonly routes?: ReadonlyArray<StackRoute> } | undefined,
): ReadonlyArray<StackRoute> =>
  root?.routes?.[0]?.state?.routes?.find((r) => r.name === "(app)")?.state
    ?.routes ?? [];

const stackRoutePath = ({ name, params = {} }: StackRoute): string | null => {
  const kind = destinationKinds.find((k) => routes[k].pattern === `/${name}`);
  const raw = Object.fromEntries(
    Object.entries(params).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
  const rt = kind === undefined ? null : routeFromParams(kind, raw);
  return rt && routePath(rt);
};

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

export const useNavigate = () => {
  const salt = useAtomValue(deviceSaltAtom);
  const navRef = useNavigationContainerRef();
  const queued = useRef<{
    readonly path: string;
    readonly over: string | null | undefined;
    readonly atMs: number;
  } | null>(null);
  const unsub = useRef<(() => void) | null>(null);
  useEffect(() => () => unsub.current?.(), []);
  return useMemo(() => {
    const stackPaths = () =>
      appStackOf(navRef.getRootState()).map(stackRoutePath);
    const pushPath = (path: string) => {
      const top = stackPaths().at(-1);
      const q = queued.current;
      const pending =
        q !== null && q.over === top && Date.now() - q.atMs < 1000
          ? q.path
          : null;
      if (path === top || path === pending) return;
      queued.current = { path, over: top, atMs: Date.now() };
      unsub.current ??= navRef.addListener("state", () => {
        if (queued.current?.path === stackPaths().at(-1)) {
          queued.current = null;
          unsub.current?.();
          unsub.current = null;
        }
      });
      router.push(path);
    };
    return {
      push: (d: Destination) => pushPath(pathOf(d, salt)),
      pushRoute: (rt: Route) => pushPath(routePath(rt)),
      reach: (d: Destination) => {
        const path = pathOf(d, salt);
        if (path === stackPaths().at(-2)) router.back();
        else pushPath(path);
      },
      replace: (d: Destination) => {
        const path = pathOf(d, salt);
        if (path === stackPaths().at(-2)) router.back();
        else router.replace(path);
      },
      openTab: (kind: TabKind) =>
        openTab(kind, appStackOf(navRef.getRootState())[0]?.name === "(tabs)"),
    };
  }, [navRef, salt]);
};

export const useTabsAtBottom = (): boolean =>
  appStackOf(useRootNavigationState())[0]?.name === "(tabs)";

export const goBack = (from: Route): void => {
  if (router.canGoBack()) return router.back();
  const up = upOf(from);
  if (up !== null) router.replace(routePath(up));
};

export const useRoute = <K extends DestinationKind>(
  kind: K,
): RouteOf<K> | null => routeFromParams(kind, useLocalSearchParams());

export const useCurrentRoute = (): Route | null => routeOfPath(usePathname());

export const useReadCurrentRoute = (): (() => Route | null) => {
  const navRef = useNavigationContainerRef();
  return useCallback(() => {
    const top = appStackOf(navRef.getRootState()).at(-1);
    if (!top) return null;
    if (top.name === "(tabs)") {
      const tab = top.state?.routes?.[top.state?.index ?? 0];
      return tab ? routeOfPath(`/${tab.name}`) : null;
    }
    const path = stackRoutePath(top);
    return path ? routeOfPath(path) : null;
  }, [navRef]);
};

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
  const salt = useAtomValue(deviceSaltAtom);
  const index = useMemo(
    () =>
      items &&
      saltedIndex(items, (item) => paramId(kind, name, valueOf(item), salt)),
    [items, kind, name, valueOf, salt],
  );
  return route === null
    ? { _tag: "NotFound" }
    : resolveSaltedId(route[name], index);
};

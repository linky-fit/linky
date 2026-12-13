import { useAtomValue } from "@linky-fit/linkstr-react";
import * as Ins from "@linky-fit/linky-core/inspector";
import * as Expor from "expo-router";
import * as React from "react";
import type { SharedValue } from "react-native-reanimated";
import * as Rt from "./routes";
export * from "./routes";
export const ComposerDockContext = React.createContext<{
  readonly height: SharedValue<number>;
  readonly sunk: SharedValue<number>;
} | null>(null);
export const useComposerSunk = () => React.use(ComposerDockContext)?.sunk;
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
  const kind = Rt.destinationKinds.find(
    (k) => Rt.routes[k].pattern === `/${name}`,
  );
  const raw = Object.fromEntries(
    Object.entries(params).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
  const rt = kind === undefined ? null : Rt.routeFromParams(kind, raw);
  return rt && Rt.routePath(rt);
};
export const openTab = (kind: Rt.TabKind, tabsAtBottom: boolean): void => {
  const startedAt = Ins.getInspectorEmissionEnabled()
    ? performance.now()
    : null;
  const path = Rt.routePath({ kind });
  if (Expor.router.canDismiss()) Expor.router.dismissAll();
  Expor.router[tabsAtBottom ? "navigate" : "replace"](path);
  if (startedAt === null || typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => {
    const commitMs = Math.round(performance.now() - startedAt);
    requestAnimationFrame(() => {
      const paintMs = Math.round(performance.now() - startedAt);
      Ins.reportAppLog({
        tag: "perf.tabSwitch",
        summary: `Tab -> ${kind} settled in ${paintMs} ms (commit ${commitMs} ms)`,
        payload: { to: kind, tabsAtBottom, commitMs, paintMs },
      });
    });
  });
};
export const useNavigate = () => {
  const salt = useAtomValue(Rt.deviceSaltAtom);
  const navRef = Expor.useNavigationContainerRef();
  const queued = React.useRef<{
    path: string;
    over: string | null | undefined;
    atMs: number;
  } | null>(null);
  const unsub = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => unsub.current?.(), []);
  return React.useMemo(() => {
    const stackPaths = () =>
      appStackOf(navRef.getRootState()).map(stackRoutePath);
    const pushPath = (path: string) => {
      const top = stackPaths().at(-1);
      const q = queued.current;
      if (
        path === top ||
        (q && q.over === top && Date.now() - q.atMs < 1000 && path === q.path)
      )
        return;
      queued.current = { path, over: top, atMs: Date.now() };
      unsub.current ??= navRef.addListener("state", () => {
        if (queued.current?.path !== stackPaths().at(-1)) return;
        queued.current = null;
        unsub.current?.();
        unsub.current = null;
      });
      Expor.router.push(path);
    };
    const backOr = (d: Rt.Destination, fallback: (p: string) => void) => {
      const path = Rt.pathOf(d, salt);
      if (path === stackPaths().at(-2)) Expor.router.back();
      else fallback(path);
    };
    return {
      push: (d: Rt.Destination) => pushPath(Rt.pathOf(d, salt)),
      pushRoute: (rt: Rt.Route) => pushPath(Rt.routePath(rt)),
      reach: (d: Rt.Destination) => backOr(d, pushPath),
      replace: (d: Rt.Destination) => backOr(d, (p) => Expor.router.replace(p)),
      openTab: (kind: Rt.TabKind) =>
        openTab(kind, appStackOf(navRef.getRootState())[0]?.name === "(tabs)"),
    };
  }, [navRef, salt]);
};
export const useTabsAtBottom = (): boolean =>
  appStackOf(Expor.useRootNavigationState())[0]?.name === "(tabs)";
export const goBack = (from: Rt.Route): void => {
  if (Expor.router.canGoBack()) return Expor.router.back();
  const up = Rt.upOf(from);
  if (up !== null) Expor.router.replace(Rt.routePath(up));
};
export const useRoute = <K extends Rt.DestinationKind>(
  kind: K,
): Rt.RouteOf<K> | null =>
  Rt.routeFromParams(kind, Expor.useLocalSearchParams());
export const useCurrentRoute = (): Rt.Route | null =>
  Rt.routeOfPath(Expor.usePathname());
export const useReadCurrentRoute = (): (() => Rt.Route | null) => {
  const navRef = Expor.useNavigationContainerRef();
  return React.useCallback(() => {
    const top = appStackOf(navRef.getRootState()).at(-1);
    if (!top) return null;
    if (top.name === "(tabs)") {
      const tab = top.state?.routes?.[top.state?.index ?? 0];
      return tab ? Rt.routeOfPath(`/${tab.name}`) : null;
    }
    const path = stackRoutePath(top);
    return path ? Rt.routeOfPath(path) : null;
  }, [navRef]);
};
export const useRouteItem = <
  K extends Rt.DestinationKind,
  N extends Rt.ParamName<K>,
  A,
>(
  kind: K,
  name: N,
  items: ReadonlyArray<A> | null,
  valueOf: (item: A) => Rt.ParamsOf<K>[N],
): Rt.SaltedIdResolution<A> => {
  const route: Rt.RouteParams<K> | null = useRoute(kind);
  const salt = useAtomValue(Rt.deviceSaltAtom);
  const index = React.useMemo(
    () =>
      items &&
      new Map(
        items.map((item) => [
          Rt.paramId(kind, name, valueOf(item), salt),
          item,
        ]),
      ),
    [items, kind, name, valueOf, salt],
  );
  if (route === null) return { _tag: "NotFound" };
  if (index === null) return { _tag: "Loading" };
  const value = index.get(route[name]);
  return value === undefined ? { _tag: "NotFound" } : { _tag: "Found", value };
};

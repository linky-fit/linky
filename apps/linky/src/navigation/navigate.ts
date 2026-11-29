import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  router,
  useLocalSearchParams,
  usePathname,
  useRootNavigationState,
} from "expo-router";
import { useMemo } from "react";
import { deviceSaltAtom } from "./deviceSalt";
import {
  destinationKinds,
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
import {
  resolveSaltedId,
  saltedIndex,
  type SaltedIdResolution,
} from "./saltedId";

interface StackRoute {
  readonly name: string;
  readonly params?: object | undefined;
}

/** The signed-in stack's screens, bottom first. */
const useAppStack = (): ReadonlyArray<StackRoute> =>
  useRootNavigationState().routes[0]?.state?.routes.find(
    (route) => route.name === "(app)",
  )?.state?.routes ?? [];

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

/**
 * `push` opens a destination above the current screen; `replace` swaps the
 * current screen for one, e.g. a form for what it saved. Neither leaves the
 * same screen twice in a row: a push of the screen on top does nothing, and a
 * replace with the screen below goes back to it.
 */
export const useNavigate = () => {
  const salt = useAtomValue(deviceSaltAtom);
  const paths = useAppStack().map(stackRoutePath);
  const top = paths.at(-1);
  const below = paths.at(-2);
  return useMemo(
    () => ({
      push: (destination: Destination) => {
        const path = pathOf(destination, salt);
        if (path !== top) router.push(path);
      },
      replace: (destination: Destination) => {
        const path = pathOf(destination, salt);
        if (path === below) router.back();
        else router.replace(path);
      },
    }),
    [below, salt, top],
  );
};

/**
 * Shows a main section's root, unwinding any screens above the tabs; without
 * tabs at the bottom, as after a cold start on a deep link, the screen left
 * there gives way to it.
 */
export const openTab = (kind: TabKind, tabsAtBottom: boolean): void => {
  const path = routePath({ kind });
  if (router.canDismiss()) router.dismissAll();
  if (tabsAtBottom) router.navigate(path);
  else router.replace(path);
};

/** Whether the tabs are the signed-in stack's bottom screen, which a cold start on a deep link leaves out. */
export const useTabsAtBottom = (): boolean =>
  useAppStack()[0]?.name === "(tabs)";

/** Returns to the previous screen, or one level up when nothing is behind it, as after a cold start on a deep link. */
export const goBack = (from: Route): void => {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  const up = upOf(from);
  if (up !== null) router.replace(routePath(up));
};

/** The route a screen of `kind` shows, from its route params; null when they name none. */
export const useRoute = <K extends DestinationKind>(
  kind: K,
): RouteOf<K> | null => routeFromParams(kind, useLocalSearchParams());

/** The route on screen, from the current path. */
export const useCurrentRoute = (): Route | null => routeOfPath(usePathname());

/**
 * The item of the device's `items` that the screen's `name` param names;
 * `items` is null while still loading. A `valueOf` defined outside the
 * component keeps the salted index to one build per list.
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

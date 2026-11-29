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
} from "./routes";
import {
  resolveSaltedId,
  saltedIndex,
  type SaltedIdResolution,
} from "./saltedId";

/** `push` opens a destination above the current screen; `replace` swaps the current screen for one, e.g. a form for what it saved. */
export const useNavigate = () => {
  const salt = useAtomValue(deviceSaltAtom);
  return useMemo(
    () => ({
      push: (destination: Destination) =>
        router.push(pathOf(destination, salt)),
      replace: (destination: Destination) =>
        router.replace(pathOf(destination, salt)),
    }),
    [salt],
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
  useRootNavigationState().routes[0]?.state?.routes.find(
    (route) => route.name === "(app)",
  )?.state?.routes[0]?.name === "(tabs)";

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

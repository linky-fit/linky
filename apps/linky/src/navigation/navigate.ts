import { router, useLocalSearchParams, usePathname } from "expo-router";
import {
  destinationFromParams,
  destinationOfPath,
  pathOf,
  upOf,
  type Destination,
  type DestinationKind,
  type DestinationOf,
  type TabKind,
} from "./routes";

/** Opens a destination above the current screen. */
export const push = (destination: Destination): void =>
  router.push(pathOf(destination));

/** Swaps the current screen for a destination, e.g. a form for what it saved. */
export const replace = (destination: Destination): void =>
  router.replace(pathOf(destination));

/** Shows a main section's root, unwinding any screens above the tabs. */
export const openTab = (kind: TabKind): void => {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(pathOf({ kind }));
};

/** Returns to the previous screen, or one level up when nothing is behind it, as after a cold start on a deep link. */
export const goBack = (from: Destination): void => {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  const up = upOf(from);
  if (up !== null) router.replace(pathOf(up));
};

/** The destination a screen of `kind` shows, from its route params; null when they name none. */
export const useDestination = <K extends DestinationKind>(
  kind: K,
): DestinationOf<K> | null =>
  destinationFromParams(kind, useLocalSearchParams());

/** The destination on screen, from the current path. */
export const useCurrentDestination = (): Destination | null =>
  destinationOfPath(usePathname());

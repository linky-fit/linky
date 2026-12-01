import { createContext, useContext, useEffect, useState } from "react";
import { Dimensions } from "react-native";
import type { TourTarget } from "./guided-tour";
import { measureInWindow, revealInWindow } from "./tour-measure";
import {
  firstOnScreen,
  sameRect,
  TOUR_MEASURE_MS,
  tourHighlight,
  type TourTargetRegistry,
} from "./tour-registry";

export const TourRegistryContext = createContext<TourTargetRegistry | null>(
  null,
);
export const TourScopeContext = createContext(true);

/** A ref that registers its element as the tour target `name`; none without a name or a `TourTargets` around it. */
export function useTourTarget(name: string | undefined) {
  const registry = useContext(TourRegistryContext);
  const active = useContext(TourScopeContext);
  // Tamagui composes a component's refs once, so the ref stays the same and registration follows in an effect.
  const [node, setNode] = useState<object | null>(null);
  useEffect(
    () =>
      node && registry && active && name ? registry.add(name, node) : undefined,
    [active, name, node, registry],
  );
  return name && registry ? setNode : undefined;
}

/**
 * The highlight of the tour target `name` in window coordinates: its topmost
 * element on screen, scrolled into view once it first appears; null while no
 * element of that name is on screen, as after its screen closed.
 */
export function useTourTargetRect(name: string | null): TourTarget | null {
  const registry = useContext(TourRegistryContext);
  const [measured, setMeasured] = useState<{
    readonly name: string;
    readonly rect: TourTarget | null;
  } | null>(null);
  useEffect(() => {
    if (!registry || name === null) return;
    let stopped = false;
    let revealed = false;
    const measure = async () => {
      const nodes = registry.nodes(name);
      const first = nodes[0];
      if (!revealed && first) {
        revealed = true;
        revealInWindow(first);
      }
      const rects = await Promise.all(nodes.map(measureInWindow));
      if (stopped) return;
      const window = Dimensions.get("window");
      const shown = firstOnScreen(rects, window);
      const rect = shown && tourHighlight(shown, window);
      setMeasured((current) =>
        current?.name === name && sameRect(current.rect, rect)
          ? current
          : { name, rect },
      );
    };
    void measure();
    const interval = setInterval(() => void measure(), TOUR_MEASURE_MS);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [name, registry]);
  return measured?.name === name ? measured.rect : null;
}

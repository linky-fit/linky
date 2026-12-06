import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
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
  const nodeRef = useRef<object | null>(null);
  const unregisterRef = useRef<(() => void) | null>(null);
  const latestRef = useRef({ active, name, registry });

  const sync = useCallback(() => {
    unregisterRef.current?.();
    unregisterRef.current = null;
    const {
      active: isActive,
      name: targetName,
      registry: reg,
    } = latestRef.current;
    const node = nodeRef.current;
    if (node && reg && isActive && targetName) {
      unregisterRef.current = reg.add(targetName, node);
    }
  }, []);

  // Tamagui composes a component's refs once, so this callback stays stable without triggering a state re-render.
  const setNode = useCallback(
    (node: object | null) => {
      if (nodeRef.current === node) return;
      nodeRef.current = node;
      sync();
    },
    [sync],
  );

  useEffect(() => {
    latestRef.current = { active, name, registry };
    sync();
    return () => {
      unregisterRef.current?.();
      unregisterRef.current = null;
    };
  }, [active, name, registry, sync]);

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

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Dimensions } from "react-native";
import { isWeb } from "tamagui";
import { size, space } from "./tokens";

export interface TourTarget {
  top: number;
  left: number;
  width: number;
  height: number;
}
export interface TourTargetRegistry {
  add(name: string, node: object): () => void;
  nodes(name: string): ReadonlyArray<object>;
}

export const makeTourTargetRegistry = (): TourTargetRegistry => {
  const byName = new Map<string, Set<object>>();
  return {
    add(name, node) {
      const nodes = byName.get(name) ?? new Set<object>();
      byName.set(name, nodes.add(node));
      return () => {
        nodes.delete(node);
      };
    },
    nodes: (name) => [...(byName.get(name) ?? [])],
  };
};

export const TourRegistryContext = createContext<TourTargetRegistry | null>(
  null,
);
export const TourScopeContext = createContext(true);

interface Measurable {
  measureInWindow(
    cb: (left: number, top: number, width: number, height: number) => void,
  ): void;
}
const isMeasurable = (node: object): node is Measurable =>
  "measureInWindow" in node && typeof node.measureInWindow === "function";

const measureInWindow = (node: object): Promise<TourTarget | null> => {
  if (isWeb) {
    if (!(node instanceof Element)) return Promise.resolve(null);
    const { top, left, width, height } = node.getBoundingClientRect();
    return Promise.resolve({ top, left, width, height });
  }
  return new Promise((resolve) => {
    if (!isMeasurable(node)) return resolve(null);
    node.measureInWindow((left, top, width, height) =>
      resolve({ top, left, width, height }),
    );
  });
};

const HIGHLIGHT_PAD = 8;
const CARD_TOP = space.huge;
const CARD_BOTTOM = size.row + space.xl;

const sameRect = (a: TourTarget | null, b: TourTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height);

export const tourCardPlacement = (
  target: TourTarget | null,
  windowHeight: number,
  keyboardHeight = 0,
) => {
  const room = windowHeight - keyboardHeight;
  const bottom = keyboardHeight > 0 ? keyboardHeight + space.md : CARD_BOTTOM;
  const below = target !== null && target.top + target.height / 2 > room / 2;
  const free = below
    ? target.top - CARD_TOP - space.md
    : windowHeight -
      bottom -
      (target ? target.top + target.height + space.md : CARD_TOP);
  return {
    edge: below ? { top: CARD_TOP } : { bottom },
    maxHeight: Math.min(Math.max(free, room / 2 - CARD_TOP), room / 2),
  };
};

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
    if (nodeRef.current && reg && isActive && targetName) {
      unregisterRef.current = reg.add(targetName, nodeRef.current);
    }
  }, []);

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
      if (!revealed && nodes[0]) {
        revealed = true;
        if (isWeb && nodes[0] instanceof Element)
          nodes[0].scrollIntoView({ block: "center", inline: "center" });
      }
      const rects = await Promise.all(nodes.map(measureInWindow));
      if (stopped) return;
      const win = Dimensions.get("window");
      const shown =
        rects
          .filter(
            (r): r is TourTarget =>
              r !== null &&
              r.width > 0 &&
              r.height > 0 &&
              r.top < win.height &&
              r.left < win.width &&
              r.top + r.height > 0 &&
              r.left + r.width > 0,
          )
          .sort((a, b) => a.top - b.top || a.left - b.left)[0] ?? null;
      const rect = shown && {
        top: Math.max(shown.top - HIGHLIGHT_PAD, HIGHLIGHT_PAD),
        left: Math.max(shown.left - HIGHLIGHT_PAD, HIGHLIGHT_PAD),
        width: Math.min(shown.width + HIGHLIGHT_PAD * 2, win.width - 16),
        height: Math.min(shown.height + HIGHLIGHT_PAD * 2, win.height - 16),
      };
      setMeasured((cur) =>
        cur?.name === name && sameRect(cur.rect, rect) ? cur : { name, rect },
      );
    };
    void measure();
    const interval = setInterval(() => void measure(), 150);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [name, registry]);
  return measured?.name === name ? measured.rect : null;
}

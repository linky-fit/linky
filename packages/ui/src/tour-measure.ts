import type { TourTarget } from "./guided-tour";

interface Measurable {
  measureInWindow(
    callback: (
      left: number,
      top: number,
      width: number,
      height: number,
    ) => void,
  ): void;
}

const isMeasurable = (node: object): node is Measurable =>
  "measureInWindow" in node && typeof node.measureInWindow === "function";

/** Where `node` is in window coordinates; null for a node that cannot be measured. */
export const measureInWindow = (node: object): Promise<TourTarget | null> =>
  new Promise((resolve) => {
    if (!isMeasurable(node)) return resolve(null);
    node.measureInWindow((left, top, width, height) =>
      resolve({ top, left, width, height }),
    );
  });

/** Scrolls `node` into view; native scroll views keep their offset. */
export const revealInWindow: (node: object) => void = () => {};

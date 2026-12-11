export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// The package builds without the DOM lib; browsers and React Native define it, Node does not.
declare const requestAnimationFrame:
  | ((callback: () => void) => number)
  | undefined;

/** Resolves on the next animation frame; without frames (Node) at once, and in a background tab, which runs none, after a fallback delay. */
export const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      setTimeout(resolve, 0);
      return;
    }
    const fallback = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(fallback);
      resolve();
    });
  });

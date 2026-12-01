import type { TourTarget } from "./guided-tour";

export const measureInWindow = async (
  node: object,
): Promise<TourTarget | null> => {
  if (!(node instanceof Element)) return null;
  const { top, left, width, height } = node.getBoundingClientRect();
  return { top, left, width, height };
};

export const revealInWindow = (node: object): void => {
  if (node instanceof Element)
    node.scrollIntoView({ block: "center", inline: "center" });
};

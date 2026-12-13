import { UIProvider } from "@linky-fit/ui";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

const mounted = new Set<() => Promise<void>>();
afterEach(async () => {
  for (const unmount of [...mounted]) await unmount();
});
export interface RenderedElement {
  readonly container: HTMLDivElement;
  readonly root: Root;
  readonly rerender: (element: ReactElement) => Promise<void>;
  readonly unmount: () => Promise<void>;
}
export const renderIntoDocument = async (
  el: ReactElement,
): Promise<RenderedElement> => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const rerender = (next: ReactElement) =>
    act(async () => root.render(<UIProvider mode="dark">{next}</UIProvider>));
  const unmount = async () => {
    if (!mounted.delete(unmount)) return;
    await act(async () => root.unmount());
    container.remove();
  };
  mounted.add(unmount);
  await rerender(el);
  return { container, root, rerender, unmount };
};

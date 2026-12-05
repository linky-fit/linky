import { UIProvider } from "@linky-fit/ui";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

const mounted = new Set<() => Promise<void>>();

// A root left mounted keeps scheduling React work after jsdom is torn down.
afterEach(async () => {
  for (const unmount of [...mounted]) await unmount();
});

export interface RenderedElement {
  readonly container: HTMLDivElement;
  readonly root: Root;
  readonly rerender: (element: ReactElement) => Promise<void>;
  readonly unmount: () => Promise<void>;
}

/** Renders a hook probe or component into the document, with handles to render it again and to unmount it. */
export const renderIntoDocument = async (
  element: ReactElement,
): Promise<RenderedElement> => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const rerender = async (next: ReactElement): Promise<void> => {
    await act(async () => {
      root.render(<UIProvider mode="dark">{next}</UIProvider>);
    });
  };
  const unmount = async (): Promise<void> => {
    if (!mounted.delete(unmount)) return;
    await act(async () => {
      root.unmount();
    });
    container.remove();
  };
  mounted.add(unmount);
  await rerender(element);
  return { container, root, rerender, unmount };
};

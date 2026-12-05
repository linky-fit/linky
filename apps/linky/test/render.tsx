import { RegistryContext } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { UIProvider } from "@linky-fit/ui";
import type { AtomRegistry } from "effect/reactivity";
import { act, StrictMode, Suspense, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

const roots: Root[] = [];

/** Unmounts every rendered screen, as leaving it does. */
export const unmountAll = () =>
  act(async () => roots.splice(0).forEach((root) => root.unmount()));

afterEach(async () => {
  await unmountAll();
  document.body.innerHTML = "";
});

/**
 * Renders a screen inside the provider and a signed-in test registry; returns
 * the container. `strict` wraps the root in Strict Mode, which mounts,
 * unmounts and mounts again as a development build does.
 */
export const render = async (
  element: ReactElement,
  registry: AtomRegistry.AtomRegistry = makeTestAppRegistry(),
  { strict = false }: { readonly strict?: boolean } = {},
) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(root);
  const tree = (
    <RegistryContext.Provider value={registry}>
      <UIProvider mode="light">
        <Suspense fallback={null}>{element}</Suspense>
      </UIProvider>
    </RegistryContext.Provider>
  );
  await act(async () => {
    root.render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  });
  return container;
};

/** Lets effects and async work settle. */
export const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

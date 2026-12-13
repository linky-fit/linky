import { RegistryContext } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { UIProvider } from "@linky-fit/ui";
import type { AtomRegistry } from "effect/reactivity";
import { act, StrictMode, Suspense, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach } from "vitest";

const roots: Root[] = [];
export const unmountAll = () =>
  act(async () => roots.splice(0).forEach((r) => r.unmount()));
afterEach(async () => {
  await unmountAll();
  document.body.innerHTML = "";
});
export const render = async (
  el: ReactElement,
  reg: AtomRegistry.AtomRegistry = makeTestAppRegistry(),
  { strict = false }: { readonly strict?: boolean } = {},
) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(root);
  const tree = (
    <RegistryContext.Provider value={reg}>
      <UIProvider mode="light">
        <Suspense fallback={null}>{el}</Suspense>
      </UIProvider>
    </RegistryContext.Provider>
  );
  await act(async () =>
    root.render(strict ? <StrictMode>{tree}</StrictMode> : tree),
  );
  return container;
};
export const settle = () =>
  act(async () => void (await new Promise((r) => setTimeout(r, 0))));

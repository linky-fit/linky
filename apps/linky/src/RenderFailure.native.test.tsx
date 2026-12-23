import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { restartApp } from "./platform/restart";
import { RenderFailure } from "./RenderFailure.native";

vi.mock("./platform/restart", () => ({ restartApp: vi.fn() }));

const NSEC = `nsec1${"q".repeat(58)}`;

afterEach(() => document.body.replaceChildren());

it("shows a phone's crash without its secrets, and a way to start over", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () =>
    root.render(<RenderFailure error={new Error(`broke near ${NSEC}`)} />),
  );
  expect(container.textContent).toContain("broke near");
  expect(container.textContent).not.toContain(NSEC);

  await act(async () =>
    container.querySelector<HTMLElement>("button, [role=button]")?.click(),
  );
  expect(restartApp).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});

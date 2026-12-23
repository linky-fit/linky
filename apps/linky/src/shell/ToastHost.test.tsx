import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { toastCommandsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ToastHost } from "./ToastHost";

afterEach(() => void vi.useRealTimers());

it("adds a toast to the live region that was there before it", async () => {
  const registry = makeTestAppRegistry();
  const screen = await render(<ToastHost />, registry);
  const region = screen.querySelector("[aria-live=polite]");
  await act(async () => {
    registry.get(toastCommandsAtom).pushToast("Saved");
  });
  expect(region?.textContent).toBe("Saved");
});

it("closes a plain toast on a tap", async () => {
  const registry = makeTestAppRegistry();
  const screen = await render(<ToastHost />, registry);
  await act(async () => {
    registry.get(toastCommandsAtom).pushToast("Saved");
  });
  const region = screen.querySelector("[aria-live=polite]");
  expect(region?.querySelector("[role=button]")).toBeNull();
  await act(async () => {
    [...(region?.querySelectorAll("*") ?? [])]
      .find(
        (element) =>
          element.textContent === "Saved" && !element.children.length,
      )
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(screen.textContent).not.toContain("Saved");
});

const HINT = "Click once more to delete.";

const renderArmed = async (action = vi.fn()) => {
  vi.useFakeTimers();
  function DeleteButton() {
    const { confirm } = useArmedAction(HINT);
    return <button onClick={() => confirm(action)}>Delete</button>;
  }
  const registry = makeTestAppRegistry();
  const host = await render(<ToastHost />, registry);
  const screen = await render(<DeleteButton />, registry);
  const press = () => act(async () => screen.querySelector("button")?.click());
  await press();
  return { action, host, press };
};

it("shows the confirmation hint for as long as the second tap counts", async () => {
  const { action, host, press } = await renderArmed();
  await act(async () => vi.advanceTimersByTime(4_999));
  expect(host.textContent).toContain(HINT);
  await act(async () => vi.advanceTimersByTime(1));
  expect(host.textContent).not.toContain(HINT);
  await press();
  expect(action).not.toHaveBeenCalled();
});

it("drops the confirmation hint once the action runs", async () => {
  const { action, host, press } = await renderArmed();
  await press();
  expect(action).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain(HINT);
});

import { router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { setTestStack, TABS_ONLY } from "../../test/route";
import { useBackFallback } from "./backFallback";
import type { Route } from "./routes";

const units: Route = { kind: "settingsUnits" };

function Screen({
  from,
  onBack,
}: {
  readonly from: Route;
  readonly onBack?: (() => void) | undefined;
}) {
  useBackFallback(from, onBack);
  return null;
}

const press = (key: string) =>
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, cancelable: true }),
    );
  });

describe("useBackFallback on the web", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setTestStack(TABS_ONLY);
  });

  it("goes one level up on Escape", async () => {
    await render(<Screen from={units} />);
    await press("Escape");
    expect(router.navigate).toHaveBeenCalledWith("/settings");
  });

  it("runs the screen's own back on Escape", async () => {
    const onBack = vi.fn();
    await render(<Screen from={units} onBack={onBack} />);
    await press("Escape");
    expect(onBack).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("leaves Escape to an open dialog", async () => {
    await render(<Screen from={units} />);
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    await press("Escape");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("ignores other keys", async () => {
    await render(<Screen from={units} />);
    await press("Enter");
    expect(router.navigate).not.toHaveBeenCalled();
  });
});

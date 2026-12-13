import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { createDockVisibility } from "./dock";

const setup = () => {
  const profile = mkdtempSync(path.join(tmpdir(), "linky-dock-"));
  onTestFinished(() => rmSync(profile, { recursive: true }));
  const app = {
    policy: "regular",
    setActivationPolicy(policy: string) {
      this.policy = policy;
    },
  };
  const launch = () => createDockVisibility(app, profile);
  return { app, launch };
};

it("the Dock icon follows the window by default, including hidden login launches", () => {
  const { app, launch } = setup();
  const dock = launch();
  expect(dock.showInDock).toBe(true);
  dock.setWindowOpen(false);
  expect(app.policy).toBe("accessory");
  dock.setWindowOpen(true);
  expect(app.policy).toBe("regular");
  dock.setWindowOpen(false);
  expect(app.policy).toBe("accessory");
});

it("Show in Dock applies immediately and survives reopening and restarting", () => {
  const { app, launch } = setup();
  const dock = launch();
  dock.setWindowOpen(true);
  dock.setShowInDock(false);
  expect(app.policy).toBe("accessory");
  dock.setWindowOpen(false);
  dock.setWindowOpen(true);
  expect(app.policy).toBe("accessory");

  const restarted = launch();
  expect(restarted.showInDock).toBe(false);
  restarted.setWindowOpen(true);
  expect(app.policy).toBe("accessory");
  restarted.setShowInDock(true);
  expect(app.policy).toBe("regular");
  expect(launch().showInDock).toBe(true);
});

it("turning Show in Dock on while hidden waits for the next open", () => {
  const { app, launch } = setup();
  const dock = launch();
  dock.setWindowOpen(false);
  dock.setShowInDock(false);
  dock.setShowInDock(true);
  expect(app.policy).toBe("accessory");
  dock.setWindowOpen(true);
  expect(app.policy).toBe("regular");
});

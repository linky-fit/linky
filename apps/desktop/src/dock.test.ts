import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDockVisibility } from "./dock";

const setup = (userData: string) => {
  const app = {
    policy: "regular",
    setActivationPolicy(policy: string) {
      this.policy = policy;
    },
  };
  const launch = () => createDockVisibility(app, userData);
  return { app, launch };
};

test("the Dock icon follows the window by default, including hidden login launches", () => {
  using profile = mkdtempDisposableSync(path.join(tmpdir(), "linky-dock-"));
  const { app, launch } = setup(profile.path);
  const dock = launch();
  assert.equal(dock.showInDock, true);
  dock.setWindowOpen(false);
  assert.equal(app.policy, "accessory");
  dock.setWindowOpen(true);
  assert.equal(app.policy, "regular");
  dock.setWindowOpen(false);
  assert.equal(app.policy, "accessory");
});

test("Show in Dock applies immediately and survives reopening and restarting", () => {
  using profile = mkdtempDisposableSync(path.join(tmpdir(), "linky-dock-"));
  const { app, launch } = setup(profile.path);
  const dock = launch();
  dock.setWindowOpen(true);
  dock.setShowInDock(false);
  assert.equal(app.policy, "accessory");
  dock.setWindowOpen(false);
  dock.setWindowOpen(true);
  assert.equal(app.policy, "accessory");

  const restarted = launch();
  assert.equal(restarted.showInDock, false);
  restarted.setWindowOpen(true);
  assert.equal(app.policy, "accessory");
  restarted.setShowInDock(true);
  assert.equal(app.policy, "regular");
  assert.equal(launch().showInDock, true);
});

test("turning Show in Dock on while hidden waits for the next open", () => {
  using profile = mkdtempDisposableSync(path.join(tmpdir(), "linky-dock-"));
  const { app, launch } = setup(profile.path);
  const dock = launch();
  dock.setWindowOpen(false);
  dock.setShowInDock(false);
  dock.setShowInDock(true);
  assert.equal(app.policy, "accessory");
  dock.setWindowOpen(true);
  assert.equal(app.policy, "regular");
});

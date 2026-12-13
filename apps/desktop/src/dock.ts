import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const createDockVisibility = (
  app: Pick<Electron.App, "setActivationPolicy">,
  userData: string,
) => {
  const marker = path.join(userData, "hide-from-dock");
  let showInDock = !existsSync(marker);
  let windowOpen = false;

  const sync = () => {
    // Electron ignores dock.hide() for one second after dock.show().
    app.setActivationPolicy(showInDock && windowOpen ? "regular" : "accessory");
  };

  return {
    get showInDock() {
      return showInDock;
    },
    setShowInDock(enabled: boolean) {
      if (enabled) rmSync(marker, { force: true });
      else writeFileSync(marker, "");
      showInDock = enabled;
      sync();
    },
    setWindowOpen(open: boolean) {
      windowOpen = open;
      sync();
    },
  };
};

import "./platform/browserPolyfills";
import * as U from "@linky-fit/ui";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { appConfig } from "./config";
import { copy } from "./copy/en";
import * as B from "./platform/browser";
import { AppShell, Page } from "./screens";
import { DeviceContext } from "./services";
import "./index.css";
const root = document.getElementById("root");
if (root) {
  const rr = createRoot(root);
  const render = (node: ReactNode) =>
    rr.render(
      <StrictMode>
        <U.UIProvider mode="dark" brand="linky">
          <U.Stack flex={1} gap="$none" backgroundColor="$background">
            {node}
          </U.Stack>
        </U.UIProvider>
      </StrictMode>,
    );
  // A reset started by the previous page finishes before anything opens storage.
  void B.finishPendingWipe().then(
    () =>
      render(
        <DeviceContext value={B.createBrowserDevice(appConfig)}>
          <AppShell />
        </DeviceContext>,
      ),
    (e: unknown) => {
      console.warn("[onchain-operator] local database reset blocked", e);
      const [title, description] = copy.openFailed.otherTab;
      render(
        <Page centered id="wipe-failed-screen">
          <U.Notice tone="warning" title={title} description={description} />
          <U.Button onPress={B.reloadApp}>{copy.reload}</U.Button>
        </Page>,
      );
    },
  );
}

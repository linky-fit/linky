import "./platform/browserPolyfills";
import { Button, Notice, Stack, UIProvider } from "@linky-fit/ui";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { appConfig } from "./config";
import { t } from "./copy";
import * as P from "./platform/browser";
import { AppShell, Page, UpdateBanner } from "./screens/App";
import { createDevice, DeviceContext } from "./services";
import { openBrowserStore } from "./storage/evolu.web";
import "./index.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  document.documentElement.lang = P.language;
  P.registerPwa();
  const root = createRoot(rootEl);
  const draw = (c: ReactNode) =>
    root.render(
      <StrictMode>
        <UIProvider mode="dark" brand="fazole">
          <Stack
            flex={1}
            gap="$none"
            backgroundColor="$background"
            data-safe-area="top"
          >
            {c}
          </Stack>
        </UIProvider>
      </StrictMode>,
    );
  void P.finishPendingWipe().then(
    () => {
      const device = createDevice(appConfig, {
        kv: P.localStorageKv,
        openStore: (a) => openBrowserStore(a, appConfig),
        servicePorts: (a) => ({
          ...P.linkstrStores(a.pubkey),
          kv: P.localStorageKv,
          keyValueStore: P.localStorageKeyValueStore,
          onOnline: P.onOnline,
          deferUpdateWhile: P.deferUpdateWhile,
        }),
        saveRecoverySeed: (a, n) =>
          void P.saveRecoverySeedToPasswordManager(a, n),
        reload: P.reloadApp,
        resetDevice: P.resetDevice,
      });
      draw(
        <DeviceContext value={device}>
          <UpdateBanner />
          <AppShell />
        </DeviceContext>,
      );
    },
    (e: unknown) => {
      console.warn("[fazole] local database reset blocked", e);
      draw(
        <Page centered testID="wipe-failed-screen">
          <Notice
            tone="warning"
            title={t("errOtherTab")}
            description={t("errOtherTabDesc")}
          />
          <Button onPress={P.reloadApp}>{t("reload")}</Button>
        </Page>,
      );
    },
  );
}

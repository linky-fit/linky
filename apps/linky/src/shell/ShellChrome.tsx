import { useAtomValue } from "@linky-fit/linkstr-react";
import type { LinkyStore } from "@linky-fit/linksync";
import { useHydrated } from "@linky-fit/linksync/react";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session";
import * as UI from "@linky-fit/ui";
import { AsyncResult } from "effect/reactivity";
import { useDiagnosticsState } from "../diagnostics/diagnostics";
import * as Boot from "../platform/browserBoot.web";
import { browserDevicePlatform } from "../platform/browserStorage.web";
function WaitLine({ store, inset }: { store: LinkyStore; inset: boolean }) {
  const { t } = useTranslation();
  const due = Boot.useDeferredOnlineReady({ delayMs: 3_000 });
  const hydrated = useHydrated(store);
  useDiagnosticsState("ui.evoluWaitBanner", {
    shown: due && !hydrated,
    hydrated,
  });
  if (!due || hydrated) return null;
  const line = (
    <UI.StatusLine busy rounded={inset} label={t("evoluRelayWaiting")} />
  );
  return inset ? (
    <UI.Stack paddingHorizontal="$lg" paddingTop="$lg">
      {line}
    </UI.Stack>
  ) : (
    line
  );
}
export function EvoluWaitBanner({ inset }: { readonly inset: boolean }) {
  const store = useAtomValue(linkyStoreAtom);
  return AsyncResult.isSuccess(store) ? (
    <WaitLine store={store.value} inset={inset} />
  ) : null;
}
const device = { native: false, devicePlatform: browserDevicePlatform };
const logBanner = (tag: string, summary: string) =>
  reportAppLog({ tag, summary, payload: {} });
export function InstallBanner() {
  const { t } = useTranslation();
  const b = Boot.useInstallPwaBanner(device);
  if (!b.visible) return null;
  const dismiss = () => {
    logBanner("installBanner.dismissed", "Install banner dismissed");
    b.dismiss();
  };
  const install = () => {
    logBanner(
      "installBanner.prompted",
      "Browser install prompt opened from the install banner",
    );
    void b.install();
  };
  return (
    <UI.Sheet
      open
      onOpenChange={(o) => !o && dismiss()}
      title={t("installPwaTitle")}
    >
      <UI.Stack gap="$lg">
        <UI.Card backgroundColor="$surfaceRaised">
          <UI.Row>
            <UI.Image
              src="/pwa-192x192.png"
              width="$row"
              height="$row"
              borderRadius="$card"
              aria-hidden
            />
            <UI.Stack flex={1} gap="$xxs">
              <UI.Text variant="title">Linky</UI.Text>
              <UI.Text variant="caption" color="$colorMuted">
                {b.appDomain}
              </UI.Text>
            </UI.Stack>
            {b.canPromptNative && (
              <UI.Button onPress={install} loading={b.prompting}>
                {t("installPwaInstall")}
              </UI.Button>
            )}
          </UI.Row>
        </UI.Card>
        <UI.Text color="$colorMuted">{t(b.intro)}</UI.Text>
        {!b.canPromptNative && (
          <>
            <UI.Divider />
            <UI.Stack gap="$none">
              {b.steps.map((s) => (
                <UI.ListRow
                  key={s.text}
                  leading={
                    <UI.Stack
                      width="$iconXl"
                      height="$iconXl"
                      alignItems="center"
                      justifyContent="center"
                      borderRadius="$control"
                      backgroundColor="$infoSoft"
                    >
                      <UI.Icon name={s.icon} size="lg" color="$infoText" />
                    </UI.Stack>
                  }
                  title={<UI.Text>{t(s.text)}</UI.Text>}
                />
              ))}
            </UI.Stack>
          </>
        )}
        <UI.Button variant="secondary" onPress={dismiss}>
          {t("installPwaDismiss")}
        </UI.Button>
      </UI.Stack>
    </UI.Sheet>
  );
}
// iOS 26 WebKit needs a fixed top-edge box to colour the status bar; background-clip: text hides its paint.
export function TopEdgeColor({ color }: { readonly color: string }) {
  return (
    <div
      aria-hidden
      data-testid="top-edge-color"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: 12,
        zIndex: 2147483647,
        pointerEvents: "none",
        backgroundColor: color,
        backgroundClip: "text",
        WebkitBackgroundClip: "text",
      }}
    />
  );
}

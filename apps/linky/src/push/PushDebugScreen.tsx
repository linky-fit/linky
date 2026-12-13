import { useAtomValue } from "@linky-fit/linkstr-react";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { Button, CodeBlock, Row, Stack } from "@linky-fit/ui";
import { useCallback, useEffect, useState } from "react";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { safeLocalStorageGet } from "../platform/browserStorage.web";
import { pushServerUrl } from "../platform/config";
import {
  registerPushNotifications,
  requestNotificationPermission,
  unregisterPushNotifications,
} from "../platform/webPush.web";

const loadReport = async () => {
  const sw = "serviceWorker" in navigator ? navigator.serviceWorker : null;
  const regs = sw
    ? await sw
        .getRegistrations()
        .then((l) =>
          l.map((r) => ({
            active: r.active?.scriptURL ?? null,
            waiting: r.waiting?.scriptURL ?? null,
            scope: r.scope,
          })),
        )
        .catch(() => [])
    : [];
  const sub = sw
    ? await sw.ready
        .then((r) => r.pushManager.getSubscription())
        .catch(() => null)
    : null;
  const key = sub?.options.applicationServerKey;
  return JSON.stringify(
    {
      pushServerUrl,
      vapidPublicKey: safeLocalStorageGet("linky.push_vapid_public_key"),
      permission:
        "Notification" in window ? Notification.permission : "unsupported",
      controller: Boolean(sw?.controller),
      endpoint: sub?.endpoint ?? null,
      appServerKey: key ? encodeBase64Url(new Uint8Array(key)) : null,
      registrations: regs,
      caches:
        "caches" in globalThis
          ? (await caches.keys().catch(() => [])).sort()
          : [],
    },
    null,
    2,
  );
};

export function PushDebugScreen() {
  const nsec = useAtomValue(currentNsecAtom);
  const { t } = useTranslation();
  const copy = useCopyText();
  const toast = usePushToast();
  const [report, setReport] = useState("{}");
  const [busy, setBusy] = useState<string | null>(null);
  const reset = useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const refresh = useCallback(() => loadReport().then(setReport), []);
  useEffect(() => {
    void loadReport().then(setReport);
  }, []);
  const run = (id: string, task?: () => Promise<void>) => {
    setBusy(id);
    void Promise.resolve(task?.())
      .then(refresh, refresh)
      .finally(() => setBusy(null));
  };

  return (
    <AppScreen route={{ kind: "advancedPushDebug" }}>
      <Stack gap="$lg">
        <Row flexWrap="wrap" gap="$sm">
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "r"}
            disabled={busy !== null}
            onPress={() => run("r")}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "reg"}
            disabled={busy !== null}
            onPress={() =>
              run("reg", async () => {
                if (!nsec) return toast(t("notificationsNotLoggedIn"));
                if (!("Notification" in window))
                  return toast(t("notificationsUnsupported"));
                if (
                  Notification.permission === "default" &&
                  !(await requestNotificationPermission())
                )
                  return toast(t("notificationsDenied"));
                const r = await registerPushNotifications(nsec);
                toast(
                  r.success
                    ? t("notificationsRegistered")
                    : (r.error ?? t("notificationsError")),
                );
              })
            }
          >
            Register
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={busy === "unreg"}
            disabled={busy !== null}
            onPress={() =>
              run("unreg", async () => {
                if (!nsec) return toast(t("notificationsNotLoggedIn"));
                toast(
                  (await unregisterPushNotifications(nsec))
                    ? "Unregistered"
                    : "Unregister failed",
                );
              })
            }
          >
            Unregister
          </Button>
          <Button
            size="sm"
            variant={reset.armed ? "danger" : "secondary"}
            loading={busy === "sw"}
            disabled={busy !== null}
            onPress={() =>
              reset.confirm(() =>
                run("sw", async () => {
                  if ("serviceWorker" in navigator)
                    await Promise.all(
                      (await navigator.serviceWorker.getRegistrations()).map(
                        (r) => r.unregister(),
                      ),
                    );
                  if ("caches" in globalThis)
                    await Promise.all(
                      (await caches.keys()).map((k) => caches.delete(k)),
                    );
                  toast("Service workers and caches reset");
                }),
              )
            }
          >
            Reset SW
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon="Copy"
            onPress={() => void copy(report)}
          >
            Copy logs
          </Button>
        </Row>
        <CodeBlock testID="push-debug-report">{report}</CodeBlock>
      </Stack>
    </AppScreen>
  );
}

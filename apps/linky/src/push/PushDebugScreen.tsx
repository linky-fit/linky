import { useAtomValue } from "@linky-fit/linkstr-react";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { Button, CodeBlock, Row, Stack } from "@linky-fit/ui";
import { useCallback, useEffect, useState } from "react";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { safeLocalStorageGet } from "../platform/browserStorage.web";
import { pushServerUrl } from "../platform/config";
import {
  appendPushDebugLog,
  clearPushDebugLog,
} from "../platform/pushDebugLog.web";
import {
  INITIAL_REPORT,
  loadPushDebugReport,
  resetServiceWorkersAndCaches,
  type PushDebugMessage,
  type PushDebugReport,
} from "../platform/pushDebugReport.web";
import { webPushOps } from "./webPush.web";

const {
  registerPushNotifications,
  requestNotificationPermission,
  unregisterPushNotifications,
} = webPushOps;

type PushDebugAction =
  | "refresh"
  | "permission"
  | "register"
  | "unregister"
  | "reset"
  | "clearLogs";

/** The Vite app's push debug page: the worker, the subscription and the push debug log, with the calls to retry each step. */
export function PushDebugScreen() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const { t } = useTranslation();
  const copyText = useCopyText();
  const pushToast = usePushToast();
  const [report, setReport] = useState<PushDebugReport>(INITIAL_REPORT);
  const [messages, setMessages] = useState<PushDebugMessage[]>([]);
  const [busyAction, setBusyAction] = useState<PushDebugAction | null>(null);
  const resetAction = useArmedAction(() =>
    pushToast(t("sensitiveActionArmedHint")),
  );
  const clearLogsAction = useArmedAction(() => pushToast(t("deleteArmedHint")));
  const refreshReport = useCallback(async () => {
    setReport(await loadPushDebugReport());
  }, []);
  useEffect(() => {
    void refreshReport();
  }, [refreshReport]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const nextText = JSON.stringify(event.data);
      setMessages((prev) =>
        [
          {
            receivedAtIso: new Date().toISOString(),
            text: nextText,
          },
          ...prev,
        ].slice(0, 10),
      );
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);
  const run = async (action: PushDebugAction, task?: () => Promise<void>) => {
    setBusyAction(action);
    try {
      await task?.();
      await refreshReport();
    } finally {
      setBusyAction(null);
    }
  };
  const requestPermission = async () => {
    const granted = await requestNotificationPermission();
    pushToast(
      granted ? t("notificationsRegistered") : t("notificationsDenied"),
    );
  };
  const register = async () => {
    if (!currentNsec) {
      pushToast(t("notificationsNotLoggedIn"));
      return;
    }
    if (!("Notification" in window)) {
      pushToast(t("notificationsUnsupported"));
      return;
    }
    if (Notification.permission === "default") {
      if (!(await requestNotificationPermission())) {
        pushToast(t("notificationsDenied"));
        return;
      }
    }
    const result = await registerPushNotifications(currentNsec);
    pushToast(
      result.success
        ? t("notificationsRegistered")
        : (result.error ?? t("notificationsEnableError")),
    );
  };
  const unregister = async () => {
    if (!currentNsec) {
      pushToast(t("notificationsNotLoggedIn"));
      return;
    }
    const ok = await unregisterPushNotifications(currentNsec);
    pushToast(ok ? "Unregistered" : "Unregister failed");
  };
  const reset = async () => {
    try {
      await resetServiceWorkersAndCaches();
      await clearPushDebugLog();
      pushToast("Service workers and caches reset");
    } catch (error) {
      pushToast(`Reset failed: ${String(error ?? "")}`);
    }
  };
  const clearLogs = async () => {
    await clearPushDebugLog();
    appendPushDebugLog("client", "debug log cleared from UI");
    pushToast("Debug log cleared");
  };
  const reportText = JSON.stringify(
    {
      ...report,
      env: {
        pushServerUrl,
        vapidPublicKey: safeLocalStorageGet("linky.push_vapid_public_key"),
      },
      recentMessages: messages,
    },
    null,
    2,
  );
  const actionButton = (
    action: PushDebugAction,
    label: string,
    onPress: () => void,
    armed = false,
  ) => (
    <Button
      size="sm"
      variant={armed ? "danger" : "secondary"}
      loading={busyAction === action}
      disabled={busyAction !== null}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  return (
    <AppScreen route={{ kind: "advancedPushDebug" }}>
      <Stack gap="$lg">
        <Row flexWrap="wrap" gap="$sm">
          {actionButton("refresh", "Refresh", () => void run("refresh"))}
          {actionButton(
            "permission",
            "Permission",
            () => void run("permission", requestPermission),
          )}
          {actionButton(
            "register",
            "Register",
            () => void run("register", register),
          )}
          {actionButton(
            "unregister",
            "Unregister",
            () => void run("unregister", unregister),
          )}
          {actionButton(
            "reset",
            "Reset SW",
            () => resetAction.confirm(() => void run("reset", reset)),
            resetAction.armed,
          )}
          {actionButton(
            "clearLogs",
            "Clear logs",
            () =>
              clearLogsAction.confirm(() => void run("clearLogs", clearLogs)),
            clearLogsAction.armed,
          )}
          <Button
            size="sm"
            variant="secondary"
            icon="Copy"
            onPress={() => void copyText(reportText)}
          >
            Copy logs
          </Button>
        </Row>

        <CodeBlock testID="push-debug-report">{reportText}</CodeBlock>
      </Stack>
    </AppScreen>
  );
}

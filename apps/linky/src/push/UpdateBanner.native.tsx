import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { Notice, Stack } from "@linky-fit/ui";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  checkOtaUpdateOnForeground,
  otaUpdatesEnabled,
} from "../platform/otaUpdate.native";
import { takeUpdateOnNextRestart } from "../platform/restart.native";

/** The phone's update prompt: a downloaded over-the-air update waits until the user takes it. */
export function UpdateBanner() {
  return otaUpdatesEnabled() ? <OtaUpdateBanner /> : null;
}

function OtaUpdateBanner() {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const { lifecycle } = useAtomValue(platformAtom);
  const { isUpdatePending, downloadedUpdate } = Updates.useUpdates();
  const [applying, setApplying] = useState(false);
  const pendingUpdateId = isUpdatePending
    ? downloadedUpdate?.updateId
    : undefined;
  useEffect(checkOtaUpdateOnForeground, []);
  useEffect(() => {
    if (pendingUpdateId === undefined) return;
    reportAppLog({
      tag: "otaUpdate.pending",
      summary: "A downloaded over-the-air update waits for the user to take it",
      links: { otaUpdate: pendingUpdateId },
      payload: { channel: Updates.channel },
    });
  }, [pendingUpdateId]);

  if (!isUpdatePending || applying) return null;
  const apply = () => {
    setApplying(true);
    reportAppLog({
      tag: "otaUpdate.reloadRequested",
      summary: "Reloading into the downloaded update once no wallet work runs",
      links: pendingUpdateId ? { otaUpdate: pendingUpdateId } : {},
      payload: { channel: Updates.channel },
    });
    // Running work may still take leases a pending reload refuses, so the reload waits until it settles.
    void (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => {
      takeUpdateOnNextRestart();
      lifecycle.reload();
    });
  };
  return (
    <Stack flexShrink={0} gap="$none" paddingTop={top}>
      <Notice
        solid
        title={t("pwaUpdateAvailable")}
        icon="RefreshCcw"
        action={{ label: t("pwaUpdateButton"), onPress: apply }}
      />
    </Stack>
  );
}

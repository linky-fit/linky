import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Notice, Stack } from "@linky-fit/ui";
import * as Updates from "expo-updates";
import { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  checkOtaUpdateOnForeground,
  otaUpdatesEnabled,
} from "../platform/otaUpdate.native";
import { useTakeOtaUpdate } from "./useTakeOtaUpdate.native";

/** The phone's update prompt: a downloaded over-the-air update waits until the user takes it. */
export function UpdateBanner() {
  return otaUpdatesEnabled() ? <OtaUpdateBanner /> : null;
}

function OtaUpdateBanner() {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const { isUpdatePending, downloadedUpdate } = Updates.useUpdates();
  const pending = isUpdatePending ? downloadedUpdate : undefined;
  const pendingUpdateId = pending?.updateId;
  const { applying, take, pendingChannel } = useTakeOtaUpdate(pending);
  useEffect(checkOtaUpdateOnForeground, []);
  useEffect(() => {
    if (pendingUpdateId === undefined) return;
    reportAppLog({
      tag: "otaUpdate.pending",
      summary: "A downloaded over-the-air update waits for the user to take it",
      links: { otaUpdate: pendingUpdateId },
      payload: { channel: pendingChannel },
    });
  }, [pendingUpdateId, pendingChannel]);

  if (!isUpdatePending || applying) return null;
  return (
    <Stack flexShrink={0} gap="$none" paddingTop={top}>
      <Notice
        solid
        title={t(
          pendingChannel === "nightly"
            ? "otaNightlyReady"
            : "pwaUpdateAvailable",
        )}
        icon="RefreshCcw"
        action={{ label: t("pwaUpdateButton"), onPress: take }}
      />
    </Stack>
  );
}

import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { UpdateInfo } from "expo-updates";
import { useState } from "react";
import { manifestChannel } from "../platform/buildInfo.native";
import { takeUpdateOnNextRestart } from "../platform/restart.native";

/** Reloads into the downloaded update once running wallet work settles; `applying` stays true until the reload. */
export function useTakeOtaUpdate(pending: UpdateInfo | undefined) {
  const updateId = pending?.updateId;
  const pendingChannel = manifestChannel(pending?.manifest);
  const { lifecycle } = useAtomValue(platformAtom);
  const [applying, setApplying] = useState(false);
  const take = () => {
    setApplying(true);
    reportAppLog({
      tag: "otaUpdate.reloadRequested",
      summary: "Reloading into the downloaded update once no wallet work runs",
      links: updateId ? { otaUpdate: updateId } : {},
      payload: { channel: pendingChannel },
    });
    // Running work may still take leases a pending reload refuses, so the reload waits until it settles.
    void (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => {
      takeUpdateOnNextRestart();
      lifecycle.reload();
    });
  };
  return { applying, take, pendingChannel };
}

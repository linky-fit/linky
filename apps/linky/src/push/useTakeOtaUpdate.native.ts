import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as Updates from "expo-updates";
import { useState } from "react";
import { takeUpdateOnNextRestart } from "../platform/restart.native";

/** Reloads into the downloaded update once running wallet work settles; `applying` stays true until the reload. */
export function useTakeOtaUpdate(updateId: string | undefined) {
  const { lifecycle } = useAtomValue(platformAtom);
  const [applying, setApplying] = useState(false);
  const take = () => {
    setApplying(true);
    reportAppLog({
      tag: "otaUpdate.reloadRequested",
      summary: "Reloading into the downloaded update once no wallet work runs",
      links: updateId ? { otaUpdate: updateId } : {},
      payload: { channel: Updates.channel },
    });
    // Running work may still take leases a pending reload refuses, so the reload waits until it settles.
    void (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => {
      takeUpdateOnNextRestart();
      lifecycle.reload();
    });
  };
  return { applying, take };
}

import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  runWrite,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import {
  useSetting,
  useSettingsRepository,
} from "@linky-fit/linky-core/react/useLinksync";

/** The synced "Pass contacts' listings on" switch; unset is on. */
export const usePassOnListings = () => {
  const settingsRepository = useSettingsRepository();
  const passOnListings = useSetting("passOnListings") ?? true;

  const setPassOnListings = React.useCallback(
    (enabled: boolean): Promise<WriteOutcome> => {
      reportAppLog({
        tag: "settings.passOnListings",
        summary: `Passing contacts' listings on turned ${enabled ? "on" : "off"}`,
        payload: { passOnListings: enabled },
      });
      return runWrite(settingsRepository.set("passOnListings", enabled));
    },
    [settingsRepository],
  );

  return { passOnListings, setPassOnListings };
};

import { useAtomValue } from "@linky-fit/linkstr-react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { allowTestMintsAtom } from "../../state/session/settings";
import { useSettingsRepository } from "../useLinksync";

export const useAllowTestMints = () => {
  const repo = useSettingsRepository();
  return {
    allowTestMints: useAtomValue(allowTestMintsAtom),
    setAllowTestMints: (allow: boolean) => {
      reportAppLog({
        tag: "settings.allowTestMints",
        summary: `Allow test mints turned ${allow ? "on" : "off"}`,
        payload: { allowTestMints: allow },
      });
      return runWrite(repo.set("allowTestMints", allow));
    },
  };
};

import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { useSetting, useSettingsRepository } from "../useLinksync";

export const usePassOnListings = () => {
  const r = useSettingsRepository();
  const passOnListings = useSetting("passOnListings") ?? true;
  const setPassOnListings = (on: boolean) => {
    const summary = `Passing contacts' listings on turned ${on ? "on" : "off"}`;
    const payload = { passOnListings: on };
    reportAppLog({ tag: "settings.passOnListings", summary, payload });
    return runWrite(r.set("passOnListings", on));
  };
  return { passOnListings, setPassOnListings };
};

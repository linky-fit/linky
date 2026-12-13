import type { CashIntent } from "@linky-fit/linkstr";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { useSetting, useSettingsRepository } from "../useLinksync";

export const useCashIntent = () => {
  const r = useSettingsRepository();
  const cashIntent = useSetting("cashIntent");
  const setCashIntent = (v: CashIntent | null) => {
    const summary = `Cash intent set to ${v ?? "none"}`;
    const payload = { cashIntent: v };
    reportAppLog({ tag: "listings.cashIntentSet", summary, payload });
    return runWrite(
      v === null ? r.remove("cashIntent") : r.set("cashIntent", v),
    );
  };
  return { cashIntent, setCashIntent };
};

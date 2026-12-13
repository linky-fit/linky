// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import type { SettingsRepository } from "@linky-fit/linksync";
import { useEffect, useRef } from "react";
import { parseProfileGeneralStatus } from "../../lib/nostrStatus";
import { runWrite } from "../../lib/storeWrite";
import { emitInspector } from "../helpers";

export const useProxyPaymentCurrenciesMigration = (p: {
  readonly setting: readonly string[] | null | undefined;
  readonly status: string | null;
  readonly settingsRepository: Pick<SettingsRepository, "set">;
  readonly hydrated: boolean;
}) => {
  const { hydrated, setting, settingsRepository: repo, status } = p;
  const busy = useRef(false);
  useEffect(() => {
    if (!hydrated || setting !== null || busy.current) return;
    const cs = parseProfileGeneralStatus(status).currencies;
    if (!cs.length) return;
    busy.current = true;
    void runWrite(repo.set("proxyPaymentCurrencies", cs)).then((out) => {
      busy.current = false;
      if (!out.ok) return;
      const summary = `Carried proxy payment currencies ${cs.join(", ")} over from the profile status`;
      emitInspector({
        channel: "evolu.migration",
        tag: "ProxyPaymentCurrenciesMovedToSetting",
        links: {},
        summary,
        payload: { currencies: cs },
      });
    });
  }, [hydrated, repo, setting, status]);
};

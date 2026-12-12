import type { LinkyScope } from "@linky-fit/linksync";
import type * as Evolu from "@evolu/common";
import type { ProtocolQuotaError } from "@evolu/common/local-first";
import { keep, lazyStateAtom } from "../platform";
import { armAtoms } from "../shell/arm";
import { ownerCommandsAtom } from "../shell/ownerCommands";
import { evoluAtom, evoluRelaySettingsAtom } from "./evolu";
export type EvoluServerStatus = "checking" | "connected" | "disconnected";
export type EvoluError = Evolu.EvoluError | ProtocolQuotaError;
interface EvoluServers {
  readonly configuredUrls: readonly string[];
  readonly disabledUrls: readonly string[];
  readonly statusByUrl: Readonly<Record<string, EvoluServerStatus>>;
  readonly reloadRequired: boolean;
}
export const evoluServersAtom = lazyStateAtom((get): EvoluServers => {
  const settings = get(evoluRelaySettingsAtom);
  return {
    configuredUrls: [...settings.configuredUrls()],
    disabledUrls: [...settings.disabledUrls()],
    statusByUrl: {},
    reloadRequired: false,
  };
});
export const evoluServerProbesReadyAtom = keep(false);
export const evoluLastErrorAtom = lazyStateAtom(
  (get): EvoluError | null => get(evoluAtom)?.run.deps.evoluError.get() ?? null,
);
export const evoluDatabaseInfoAtom = keep<{
  readonly bytes: number | null;
  readonly tableCounts: Readonly<Record<string, number | null>>;
  readonly historyCount: number | null;
  readonly updatedAtMs: number | null;
}>({ bytes: null, tableCounts: {}, historyCount: null, updatedAtMs: null });
export const newEvoluServerUrlAtom = keep("");
export const evoluWipeBusyAtom = keep(false);
export const evoluClearArm = armAtoms<true>(5000);
export const rotatingShardScopeAtom = keep<LinkyScope | null>(null);
export const evoluStorageCommandsAtom = ownerCommandsAtom<{
  readonly wipeEvoluStorage: () => Promise<void>;
}>();

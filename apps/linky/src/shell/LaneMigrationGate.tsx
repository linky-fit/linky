// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import {
  useLaneToShardMigration,
  type LaneMigrationPlatform,
} from "@linky-fit/linky-core/react/migrations/useLaneToShardMigration";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { LoadingState, Screen, Text } from "@linky-fit/ui";
import { Suspense, useMemo, type ReactNode } from "react";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";

const lanePlatform = ({
  kv,
  secrets,
  wallet,
}: PlatformPorts): LaneMigrationPlatform => ({
  keyValueStore: wallet.keyValueStore,
  kv,
  readSlip39Seed: async () => {
    const seed = await secrets.read(NOSTR_SLIP39_SEED_STORAGE_KEY);
    return seed._tag === "Found" ? seed.value : null;
  },
});

function MigratingDataScreen() {
  const { t } = useTranslation();
  return (
    <Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <LoadingState label={t("migratingDataTitle")} />
      <Text color="$colorMuted" textAlign="center">
        {t("migratingDataBody")}
      </Text>
    </Screen>
  );
}

function Gate({ children }: { readonly children: ReactNode }) {
  const platform = useAtomValue(platformAtom);
  const migrating = useLaneToShardMigration(
    useMemo(() => lanePlatform(platform), [platform]),
  );
  useDiagnosticsState("ui.laneMigrationGate", { migrating });
  return migrating ? <MigratingDataScreen /> : children;
}

/**
 * Copies the data releases before 26.9.18 kept in per-scope owner lanes into
 * the shards, holding the signed-in shell back on a device's first run as
 * the Vite app does, and re-ingests lane rows older releases write during
 * the grace period.
 */
export function LaneMigrationGate({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <Suspense fallback={<MigratingDataScreen />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}

import { useAtomValue } from "@linky-fit/linkstr-react";
import { EVOLU_DIAGNOSTICS_STORAGE_KEY } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { useOpenedEvolu } from "@linky-fit/linky-core/react/settings/evolu";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useLinkyStore } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluRelaySettingsAtom } from "@linky-fit/linky-core/state/session/evolu";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { ListRow, Section, Spinner, Switch } from "@linky-fit/ui";
import { useState } from "react";
import { exportEvoluDiagnostics } from "./exportDiagnostics";

/** The switch that records the Evolu diagnostics log from the next start, and its download with a redacted database dump. */
export function EvoluDiagnosticsSection() {
  const { t } = useTranslation();
  const { kv } = useAtomValue(platformAtom);
  const { evolu, run } = useOpenedEvolu();
  const store = useLinkyStore();
  const relays = useAtomValue(evoluRelaySettingsAtom);
  const pushToast = usePushToast();
  const [recording, setRecording] = useState(
    () => kv.getItem(EVOLU_DIAGNOSTICS_STORAGE_KEY) === "true",
  );
  const [downloading, setDownloading] = useState(false);
  const setRecordingStored = (on: boolean) => {
    kv.setItem(EVOLU_DIAGNOSTICS_STORAGE_KEY, String(on));
    setRecording(on);
  };
  const download = async () => {
    setDownloading(true);
    try {
      await exportEvoluDiagnostics({
        evolu,
        store,
        syncState: run.deps.syncState.get(),
        relayUrls: relays.activeUrls(),
        kv,
        title: t("evoluDiagnostics"),
      });
      pushToast(t("evoluDiagnosticsDownloaded"));
    } catch (error) {
      pushToast(
        `${t("errorPrefix")}: ${getUnknownErrorMessage(error, "unknown")}`,
      );
    } finally {
      setDownloading(false);
    }
  };
  return (
    <Section>
      <ListRow
        icon="FileText"
        title={t("evoluDiagnostics")}
        description={t("evoluDiagnosticsHint")}
        testID="evolu-diagnostics"
        trailing={
          <Switch
            accessibilityLabel={t("evoluDiagnostics")}
            value={recording}
            onValueChange={setRecordingStored}
          />
        }
      />
      <ListRow
        icon="Download"
        title={t("downloadEvoluDiagnostics")}
        testID="evolu-diagnostics-download"
        trailing={downloading ? <Spinner /> : null}
        disabled={downloading}
        onPress={() => void download()}
      />
    </Section>
  );
}

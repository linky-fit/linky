import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Notice } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";

export function OtaUpdatesScreen() {
  const { t } = useTranslation();
  return (
    <AppScreen route={{ kind: "advancedOtaUpdates" }}>
      <Notice title={t("otaUpdatesOff")} />
    </AppScreen>
  );
}

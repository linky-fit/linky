import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { Notice } from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";
export const OtaUpdatesScreen = () => (
  <AppScreen route={{ kind: "advancedOtaUpdates" }}>
    <Notice title={useTranslation().t("otaUpdatesOff")} />
  </AppScreen>
);

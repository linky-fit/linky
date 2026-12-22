import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { Redirect } from "expo-router";
import { routePath } from "../../../src/navigation/routes";
import { SupportScreen } from "../../../src/settings/SupportScreen";

export default function SettingsSupportRoute() {
  if (!isFeatureEnabled("supportLinky"))
    return <Redirect href={routePath({ kind: "settings" })} />;
  return <SupportScreen />;
}

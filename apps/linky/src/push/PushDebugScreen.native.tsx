import { Redirect } from "expo-router";
import { routePath } from "../navigation/routes";

/** Phones run no service worker to report on; an old link opens the inspector. */
export function PushDebugScreen() {
  return <Redirect href={routePath({ kind: "advancedInspector" })} />;
}

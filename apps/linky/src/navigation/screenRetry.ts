import { createElement, type ComponentType } from "react";
import { RetriedScreen } from "./RetriedScreen";
import { patternOfRouteFile } from "./routes";
import { failedScriptUrl, type MissedScreen } from "./screenDownload";

interface RouteModule {
  readonly default: ComponentType<object>;
}
type RouteLoad = RouteModule | Promise<RouteModule>;

/** The part of Metro's `require.context` over `app/` that expo-router reads. */
interface RouteFiles {
  (file: string): RouteLoad & { readonly _result?: RouteLoad };
  keys(): string[];
}

/** It holds the providers the notice needs, and nothing of the app shows before it. */
const ROOT_LAYOUT = "./_layout.tsx";

/**
 * React keeps a lazy screen's failed load for good, so a screen that fails to
 * download loads as one that says so and tries again.
 */
export const withScreenRetry = <F extends RouteFiles>(files: F) =>
  Object.assign((file: string): RouteLoad => {
    const load = () => {
      const loading = files(file);
      return loading._result ?? loading;
    };
    const loading = load();
    if (file === ROOT_LAYOUT || !(loading instanceof Promise)) return loading;
    return loading.catch((error: unknown) => {
      if (failedScriptUrl(error) === null) throw error;
      let loaded: ComponentType<object> | null = null;
      const screen: MissedScreen = {
        pattern: patternOfRouteFile(file),
        load: async () => (loaded = (await load()).default),
        loaded: () => loaded,
      };
      return {
        default: (props: object) =>
          createElement(RetriedScreen, { screen, props }),
      };
    });
  }, files);

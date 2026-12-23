import { ExpoRoot } from "expo-router";
import { ctx } from "expo-router/_ctx";
import "expo-router/build/fast-refresh";
import { Head } from "expo-router/head";
import { withScreenRetry } from "./screenRetry";

const context = withScreenRetry(ctx);

/** Apart from its registration in startRouter.ts, so Fast Refresh of a changed route list does not register the root again. */
export function RouterRoot() {
  return (
    <Head.Provider>
      <ExpoRoot context={context} />
    </Head.Provider>
  );
}

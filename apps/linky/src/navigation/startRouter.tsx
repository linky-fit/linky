// expo-router/entry with one change: a screen that fails to download can be retried.
import "@expo/metro-runtime";
import { ExpoRoot } from "expo-router";
import { ctx } from "expo-router/_ctx";
import "expo-router/build/fast-refresh";
import { renderRootComponent } from "expo-router/build/renderRootComponent";
import { Head } from "expo-router/head";
import { withScreenRetry } from "./screenRetry";

const context = withScreenRetry(ctx);

function App() {
  return (
    <Head.Provider>
      <ExpoRoot context={context} />
    </Head.Provider>
  );
}

renderRootComponent(App);

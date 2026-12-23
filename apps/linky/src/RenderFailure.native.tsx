import { UIProvider } from "@linky-fit/ui";
import { useColorScheme } from "react-native";
import { AppFailure } from "./BootScreens.native";

/** The phone's crash screen; its reload starts the app over on its first screen. */
export function RenderFailure({ error }: { readonly error: unknown }) {
  return (
    <UIProvider mode={useColorScheme() === "dark" ? "dark" : "light"}>
      <AppFailure title="appCrashed" error={error} />
    </UIProvider>
  );
}

import { translations } from "@linky-fit/linky-core/i18n/index";
import { readStoredLang } from "@linky-fit/linky-core/utils/lang";
import {
  Button,
  CodeBlock,
  Row,
  ScrollView,
  Stack,
  Text,
  UIProvider,
} from "@linky-fit/ui";
import { useColorScheme } from "react-native";
import { readColorModePreference } from "./colorMode";
import {
  clearCacheAndReload,
  downloadBootDiagnostics,
  formatBootError,
} from "./platform/bootGuard";
import { getPrimaryBrowserLanguage } from "./platform/browserLanguage.web";
import { localStorageKv } from "./platform/browserStorage.web";

/** The crash screen, in the stored language and appearance, since the failed tree may have held both. */
export function RenderFailure({ error }: { readonly error: unknown }) {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const preference = readColorModePreference(localStorageKv);
  const text =
    translations[readStoredLang(localStorageKv, getPrimaryBrowserLanguage())];
  return (
    <UIProvider mode={preference === "auto" ? systemMode : preference}>
      <ScrollView height="100%" backgroundColor="$background">
        <Stack padding="$xxxl">
          <Text variant="heading" role="heading">
            {text.appCrashed}
          </Text>
          <CodeBlock>{formatBootError(error)}</CodeBlock>
          <Row flexWrap="wrap" gap="$sm">
            <Button onPress={() => void downloadBootDiagnostics()}>
              {text.downloadBootDiagnostics}
            </Button>
            <Button variant="secondary" onPress={clearCacheAndReload}>
              {text.reloadApp}
            </Button>
          </Row>
        </Stack>
      </ScrollView>
    </UIProvider>
  );
}

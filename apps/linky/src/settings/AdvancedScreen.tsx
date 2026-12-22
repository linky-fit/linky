import { useAtomValue } from "@linky-fit/linkstr-react";
import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import {
  useContactsRepository,
  useWalletRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { ListRow, Section, Spinner, Stack } from "@linky-fit/ui";
import { Effect } from "effect";
import { useCallback } from "react";
import { Platform } from "react-native";
import { AppScreen } from "../navigation/AppScreen";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { appDataFiles } from "../platform/appDataFiles";
import { isCancelledShareError } from "../platform/fileExport";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";

/** Backup export and import of contacts and wallet rows, where the platform can save and pick files. */
const useAppDataActions = () => {
  const { t } = useTranslation();
  const { operations } = useWalletInventory();
  const { allProofs } = useWalletRepository();
  const lifecycle = useLinkshuCommands()?.cashuTransferLifecycle ?? null;
  const loadCashuProofs = useCallback(
    () => Effect.runPromise(allProofs),
    [allProofs],
  );
  const save = useCallback(
    async (file: Parameters<NonNullable<typeof appDataFiles>["save"]>[0]) => {
      await appDataFiles?.save(file);
    },
    [],
  );
  return useAppDataTransfer({
    cashuOperations: operations,
    loadCashuProofs,
    contacts: useAtomValue(contactsAtom),
    contactsRepository: useContactsRepository(),
    currentNpub: useAtomValue(currentNpubAtom),
    importCashuLegacyRows: lifecycle?.importLegacyRows ?? null,
    importCashuOperation: lifecycle?.importOperation ?? null,
    importCashuProofs: lifecycle?.importProofs ?? null,
    pushToast: usePushToast(),
    t,
    saveFile: save,
    isCancelledShareError,
  });
};

/** The maintenance tools: tokens, data export and import, contact dedupe, restart, the inspector and Evolu's data. */
export function AdvancedScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const routeKind = useCurrentRoute()?.kind;
  const { lifecycle } = useAtomValue(platformAtom);
  const { dedupeContacts, dedupeContactsIsBusy } = useDedupeContacts();
  const { exportAppData, handleImportAppDataFilePicked } = useAppDataActions();
  const notBuilt = appDataFiles === null ? t("notBuiltYet") : undefined;
  return (
    <AppScreen route={{ kind: "advanced" }}>
      <Stack gap="$xl">
        <Section grouped>
          <ListRow
            icon="Coins"
            title={t("tokens")}
            testID="open-cashuTokens"
            active={routeKind === "cashuTokens"}
            onPress={() => push({ kind: "cashuTokens" })}
          />
          <ListRow
            icon="Upload"
            title={t("exportData")}
            testID="advanced-export"
            value={notBuilt}
            disabled={appDataFiles === null}
            onPress={exportAppData}
          />
          <ListRow
            icon="Download"
            title={t("importData")}
            testID="advanced-import"
            value={notBuilt}
            disabled={appDataFiles === null}
            onPress={() =>
              void appDataFiles?.pickText().then(handleImportAppDataFilePicked)
            }
          />
          <ListRow
            icon="BrushCleaning"
            title={t("dedupeContacts")}
            testID="advanced-dedupe"
            trailing={dedupeContactsIsBusy ? <Spinner /> : null}
            disabled={dedupeContactsIsBusy}
            onPress={() => void dedupeContacts()}
          />
          <ListRow
            icon="RotateCw"
            title={t("reloadApp")}
            testID="advanced-reload"
            onPress={lifecycle.reload}
          />
        </Section>
        <Section grouped>
          <ListRow
            icon="Bug"
            title={t("nostrInspector")}
            testID="open-advancedInspector"
            active={routeKind === "advancedInspector"}
            onPress={() => push({ kind: "advancedInspector" })}
          />
          {Platform.OS !== "web" && isFeatureEnabled("otaUpdateSettings") && (
            <ListRow
              icon="Smartphone"
              title={t("otaUpdates")}
              testID="open-advancedOtaUpdates"
              active={routeKind === "advancedOtaUpdates"}
              onPress={() => push({ kind: "advancedOtaUpdates" })}
            />
          )}
          <ListRow
            icon="Cloud"
            title={t("evoluData")}
            testID="open-evoluCurrentData"
            onPress={() => push({ kind: "evoluCurrentData" })}
          />
        </Section>
      </Stack>
    </AppScreen>
  );
}

import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import * as Sync from "@linky-fit/linky-core/react/useLinksync";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { Effect } from "effect";
import { useCallback, type ComponentProps } from "react";
import { Platform } from "react-native";
import { useCurrentRoute } from "../navigation/navigate";
import { appDataFiles } from "../platform/appDataFiles";
import { isCancelledShareError } from "../platform/fileExport";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import * as S from "./shared";

const { ListRow, Section, Spinner, Stack } = S.UI;
const { useAtomValue } = S.LReact;
type AdvDest =
  | "cashuTokens"
  | "advancedInspector"
  | "advancedOtaUpdates"
  | "evoluCurrentData";
type Extra = Partial<ComponentProps<typeof ListRow>>;

export function AdvancedScreen() {
  const { t } = S.useTranslation();
  const { push } = S.useNavigate();
  const kind = useCurrentRoute()?.kind;
  const { lifecycle } = useAtomValue(S.platformAtom);
  const { dedupeContacts, dedupeContactsIsBusy: busy } = useDedupeContacts();
  const { allProofs } = Sync.useWalletRepository();
  const lc = useLinkshuCommands()?.cashuTransferLifecycle ?? null;
  const loadCashuProofs = useCallback(
    () => Effect.runPromise(allProofs),
    [allProofs],
  );
  const saveFile = useCallback(
    async (f: Parameters<NonNullable<typeof appDataFiles>["save"]>[0]) => {
      await appDataFiles?.save(f);
    },
    [],
  );
  const { exportAppData, handleImportAppDataFilePicked: onPicked } =
    useAppDataTransfer({
      cashuOperations: useWalletInventory().operations,
      loadCashuProofs,
      contacts: useAtomValue(contactsAtom),
      contactsRepository: Sync.useContactsRepository(),
      currentNpub: useAtomValue(currentNpubAtom),
      importCashuLegacyRows: lc?.importLegacyRows ?? null,
      importCashuOperation: lc?.importOperation ?? null,
      importCashuProofs: lc?.importProofs ?? null,
      pushToast: S.usePushToast(),
      t,
      saveFile,
      isCancelledShareError,
    });
  const noFiles = appDataFiles === null;
  const fEx: Extra = {
    value: noFiles ? t("notBuiltYet") : undefined,
    disabled: noFiles,
  };
  const dEx: Extra = { trailing: busy ? <Spinner /> : null, disabled: busy };
  const nav = (
    icon: S.UI.IconName,
    title: string,
    d: AdvDest,
    track = true,
  ) => (
    <ListRow
      icon={icon}
      title={title}
      testID={`open-${d}`}
      active={track ? kind === d : undefined}
      onPress={() => push({ kind: d })}
    />
  );
  const act = (
    icon: S.UI.IconName,
    title: string,
    id: string,
    onPress: () => void,
    ex?: Extra,
  ) => (
    <ListRow icon={icon} title={title} testID={id} onPress={onPress} {...ex} />
  );
  const pick = () => void appDataFiles?.pickText().then(onPicked);
  const dedupe = () => void dedupeContacts();
  const ota =
    Platform.OS !== "web"
      ? nav("Smartphone", t("otaUpdates"), "advancedOtaUpdates")
      : null;
  return (
    <S.AppScreen route={{ kind: "advanced" }}>
      <Stack gap="$xl">
        <Section grouped>
          {nav("Coins", t("tokens"), "cashuTokens")}
          {act(
            "Upload",
            t("exportData"),
            "advanced-export",
            exportAppData,
            fEx,
          )}
          {act("Download", t("importData"), "advanced-import", pick, fEx)}
          {act(
            "BrushCleaning",
            t("dedupeContacts"),
            "advanced-dedupe",
            dedupe,
            dEx,
          )}
          {act("RotateCw", t("reloadApp"), "advanced-reload", lifecycle.reload)}
        </Section>
        <Section grouped>
          {nav("Bug", t("nostrInspector"), "advancedInspector")}
          {ota}
          {nav("Cloud", t("evoluData"), "evoluCurrentData", false)}
        </Section>
      </Stack>
    </S.AppScreen>
  );
}

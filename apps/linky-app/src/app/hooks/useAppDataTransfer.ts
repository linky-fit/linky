import { useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import {
  useContactsRepository,
  useWalletRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { isCancelledShareError, saveFile } from "../../platform/fileExport";
import { useLinkshuCommands } from "./composition/useLinkshuComposition";
import { usePushToast, useTranslation } from "./shell";
import { useWalletInventory } from "./wallet/useWalletInventory";

/** Backup export and import of contacts and wallet rows, for Settings. */
export const useAppDataActions = () => {
  const { operations } = useWalletInventory();
  const { allProofs } = useWalletRepository();
  const lifecycle = useLinkshuCommands()?.cashuTransferLifecycle ?? null;
  const loadCashuProofs = React.useCallback(
    () => Effect.runPromise(allProofs),
    [allProofs],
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
    t: useTranslation().t,
    saveFile,
    isCancelledShareError,
  });
};

import { toContactTextFields } from "@linky-fit/linky-core/lib/contactFields";
import { Effect, Option, Schema, Struct } from "effect";
import {
  ImportProofDraft,
  LegacyTokenRow,
  NewOperation,
} from "@linky-fit/linkshu";
import type { StoredOperation, StoredProof } from "@linky-fit/linkshu";
import {
  createId,
  type ContactId,
  type ContactsRepository,
} from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  isCancelledShareError,
  saveFile,
  type FileExport,
} from "../../platform/fileExport";
import { JsonValue } from "@linky-fit/linky-core/types/json";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { asRecord } from "@linky-fit/linky-core/utils/validation";
import { createCashuTokenId } from "@linky-fit/linky-core/lib/cashuTokenIdentity";
import {
  CASHU_TOKEN_STATE_ACCEPTED,
  normalizeCashuTokenState,
} from "@linky-fit/linky-core/lib/cashuTokenState";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  useLinkshuCommands,
  type CashuTransferLifecycle,
} from "./composition/useLinkshuComposition";
import { usePushToast, useTranslation } from "./shell";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  useContactsRepository,
  useWalletRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useWalletInventory } from "./wallet/useWalletInventory";
import type { Translate } from "@linky-fit/linky-core/i18n/index";

type ImportableContact = ContactRowLike & { id: ContactId };

const decodeImportProofDrafts = Schema.decodeUnknownOption(
  Schema.Array(ImportProofDraft),
);
const decodeNewOperation = Schema.decodeUnknownOption(NewOperation);
const decodeLegacyTokenRow = Schema.decodeUnknownOption(LegacyTokenRow);

interface ExportSource {
  cashuOperations: readonly StoredOperation[];
  cashuProofs: readonly StoredProof[];
  contacts: readonly ContactRowLike[];
  title: string;
}

const buildExportFile = ({
  cashuOperations,
  cashuProofs,
  contacts,
  title,
}: ExportSource): FileExport => {
  const now = new Date();
  const filenameDate = now.toISOString().slice(0, 10);

  const payload = {
    app: "linky",
    version: 2,
    exportedAt: now.toISOString(),
    contacts: contacts.map((contact) => ({
      name: (contact.name ?? "").trim() || null,
      npub: (contact.npub ?? "").trim() || null,
      lnAddress: (contact.lnAddress ?? "").trim() || null,
      groupName: (contact.groupName ?? "").trim() || null,
      groupNamesJson: (contact.groupNamesJson ?? "").trim() || null,
    })),
    cashuProofs: cashuProofs.map((proof) => ({
      mint: proof.mint,
      unit: proof.unit,
      keysetId: proof.keysetId,
      amount: proof.amount,
      secret: proof.secret,
      C: proof.C,
      dleq: proof.dleq,
      state: proof.state,
      operationId: proof.operationId,
    })),
    cashuOperations: cashuOperations.map((operation) =>
      Struct.omit(operation, ["id"]),
    ),
  };

  const text = JSON.stringify(payload, null, 2);
  return {
    blob: new Blob([text], { type: "text/plain;charset=utf-8" }),
    fileName: `linky-export-${filenameDate}.txt`,
    title,
  };
};

interface UseAppDataTransferParams<TContact extends ImportableContact> {
  cashuOperations: readonly StoredOperation[];
  /** Every proof, spent included; read only when exporting. */
  loadCashuProofs: () => Promise<readonly StoredProof[]>;
  contacts: readonly TContact[];
  contactsRepository: Pick<ContactsRepository, "insert" | "update">;
  currentNpub: string | null;
  /** Null until the wallet runtime is ready to restore wallet rows. */
  importCashuLegacyRows: CashuTransferLifecycle["importLegacyRows"] | null;
  importCashuOperation: CashuTransferLifecycle["importOperation"] | null;
  importCashuProofs: CashuTransferLifecycle["importProofs"] | null;
  pushToast: (message: string) => void;
  t: Translate;
}

export const useAppDataTransfer = <TContact extends ImportableContact>({
  cashuOperations,
  loadCashuProofs,
  contacts,
  contactsRepository,
  currentNpub,
  importCashuLegacyRows,
  importCashuOperation,
  importCashuProofs,
  pushToast,
  t,
}: UseAppDataTransferParams<TContact>) => {
  const exportAppData = React.useCallback(() => {
    const summary = {
      contacts: contacts.length,
      operations: cashuOperations.length,
    };
    const run = async () => {
      const cashuProofs = await loadCashuProofs();
      const file = buildExportFile({
        cashuOperations,
        cashuProofs,
        contacts,
        title: t("exportData"),
      });
      await saveFile(file);
      reportAppLog({
        tag: "AppDataExported",
        summary: "App data export handed to the platform",
        payload: {
          ...summary,
          proofs: cashuProofs.length,
          fileName: file.fileName,
          size: file.blob.size,
        },
      });
      pushToast(t("exportDone"));
    };
    void run().catch((error: unknown) => {
      if (isCancelledShareError(error)) return;
      reportAppLog({
        tag: "AppDataExportFailed",
        summary: "App data export failed",
        payload: { ...summary, error },
      });
      pushToast(t("exportFailed"));
    });
  }, [cashuOperations, loadCashuProofs, contacts, pushToast, t]);

  const importAppDataFromText = React.useCallback(
    async (text: string) => {
      const sanitizeText = (value: unknown, maxLen: number): string | null => {
        const raw = String(value ?? "").trim();
        if (!raw) return null;
        return raw.length > maxLen ? raw.slice(0, maxLen) : raw;
      };

      let parsed: JsonValue;
      try {
        parsed = Schema.decodeUnknownSync(Schema.fromJsonString(JsonValue))(
          text,
        );
      } catch {
        pushToast(t("importInvalid"));
        return;
      }

      const root = asRecord(parsed);
      if (!root) {
        pushToast(t("importInvalid"));
        return;
      }

      const importedContacts = Array.isArray(root.contacts)
        ? root.contacts
        : [];
      const importedProofs = Array.isArray(root.cashuProofs)
        ? root.cashuProofs
        : [];
      const importedOperations = Array.isArray(root.cashuOperations)
        ? root.cashuOperations
        : [];
      // Version 1 backups carry token rows of the previous storage model;
      // they are ingested like the legacy table is on load.
      const importedTokens = Array.isArray(root.cashuTokens)
        ? root.cashuTokens
        : [];
      const hasWalletRows =
        importedProofs.length > 0 ||
        importedOperations.length > 0 ||
        importedTokens.length > 0;

      if (
        hasWalletRows &&
        (importCashuProofs === null ||
          importCashuOperation === null ||
          importCashuLegacyRows === null)
      ) {
        pushToast(t("importWalletNotReady"));
        return;
      }

      // A lightning address is not an identity: contacts match on npub, and a
      // contact without one is skipped only when an identical row exists.
      const addressOnlyKey = (
        name: string | null | undefined,
        lnAddress: string | null | undefined,
      ) => `${(name ?? "").trim()}\n${(lnAddress ?? "").trim().toLowerCase()}`;
      const existingByNpub = new Map<string, TContact>();
      const addressOnlyKeys = new Set<string>();
      for (const contact of contacts) {
        const npub = (contact.npub ?? "").trim();
        if (npub) existingByNpub.set(npub, contact);
        else
          addressOnlyKeys.add(addressOnlyKey(contact.name, contact.lnAddress));
      }
      const insertedNpubs = new Set<string>();
      const ownNpub = (currentNpub ?? "").trim();

      let addedContacts = 0;
      let updatedContacts = 0;
      let addedTokens = 0;
      let restoredOperations = 0;

      for (const item of importedContacts) {
        const rec = asRecord(item);
        if (!rec) continue;

        const name = sanitizeText(rec.name, 1000);
        const npub = sanitizeText(rec.npub, 1000);
        const lnAddressRaw = sanitizeText(rec.lnAddress, 1000);
        const lnAddress = lnAddressRaw ? lnAddressRaw : null;
        const groupName = sanitizeText(rec.groupName, 1000);
        const groupNamesJson = sanitizeText(rec.groupNamesJson, 1000);

        if (!name && !npub && !lnAddress) continue;
        // An export may carry the account itself as a contact; it never comes back in.
        if (npub && npub === ownNpub) continue;

        const existing = npub ? existingByNpub.get(npub) : undefined;
        if (
          !existing &&
          (npub
            ? insertedNpubs.has(npub)
            : addressOnlyKeys.has(addressOnlyKey(name, lnAddress)))
        ) {
          continue;
        }

        const payload = toContactTextFields({
          name,
          npub,
          lnAddress,
          groupName,
          groupNamesJson,
        });

        if (existing) {
          const previous = toContactTextFields(existing);
          const merged = {
            name: payload.name ?? previous.name,
            npub: payload.npub ?? previous.npub,
            lnAddress: payload.lnAddress ?? previous.lnAddress,
            groupName: payload.groupName ?? previous.groupName,
            groupNamesJson: payload.groupNamesJson ?? previous.groupNamesJson,
          };

          const result = await runWrite(
            contactsRepository.update(existing.id, merged),
          );
          if (result.ok) updatedContacts += 1;
        } else {
          const result = await runWrite(
            contactsRepository.insert({
              id: createId<"Contact">(),
              ...payload,
            }),
          );
          if (result.ok) {
            addedContacts += 1;
            if (npub) insertedNpubs.add(npub);
            else addressOnlyKeys.add(addressOnlyKey(name, lnAddress));
          }
        }
      }

      if (
        importCashuProofs !== null &&
        importCashuOperation !== null &&
        importCashuLegacyRows !== null
      ) {
        // Operations first, so imported proofs can point at them.
        for (const item of importedOperations) {
          const draft = decodeNewOperation(item);
          if (Option.isNone(draft)) continue;
          await importCashuOperation(draft.value);
          restoredOperations += 1;
        }
        const drafts = decodeImportProofDrafts(importedProofs);
        if (Option.isSome(drafts) && drafts.value.length > 0) {
          addedTokens += await importCashuProofs(drafts.value);
        }
        const legacyRows = importedTokens.flatMap((item) => {
          const rec = asRecord(item);
          const token = String(rec?.token ?? "").trim();
          if (!rec || !token) return [];
          const row = decodeLegacyTokenRow({
            id: createCashuTokenId(token),
            originalTokenText: sanitizeText(rec.rawToken, 100000) ?? token,
            tokenText: token,
            state:
              normalizeCashuTokenState(rec.state) ?? CASHU_TOKEN_STATE_ACCEPTED,
            error: sanitizeText(rec.error, 1000),
            createdAt: nowSeconds(),
          });
          return Option.isSome(row) ? [row.value] : [];
        });
        if (legacyRows.length > 0) {
          const report = await importCashuLegacyRows(legacyRows);
          addedTokens += report.proofs;
        }
      }

      if (
        addedContacts === 0 &&
        updatedContacts === 0 &&
        addedTokens === 0 &&
        restoredOperations === 0
      ) {
        pushToast(t("importNothing"));
        return;
      }

      pushToast(
        t("importDone")
          .replace("{added}", String(addedContacts))
          .replace("{updated}", String(updatedContacts))
          .replace("{proofs}", String(addedTokens))
          .replace("{operations}", String(restoredOperations)),
      );
    },
    [
      contacts,
      contactsRepository,
      currentNpub,
      importCashuLegacyRows,
      importCashuOperation,
      importCashuProofs,
      pushToast,
      t,
    ],
  );

  const handleImportAppDataFilePicked = React.useCallback(
    async (file: File | null) => {
      if (!file) return;
      try {
        const text = await file.text();
        await importAppDataFromText(text);
      } catch {
        pushToast(t("importFailed"));
      }
    },
    [importAppDataFromText, pushToast, t],
  );

  return { exportAppData, handleImportAppDataFilePicked };
};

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
  });
};

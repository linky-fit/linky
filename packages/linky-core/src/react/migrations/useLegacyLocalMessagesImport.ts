// removal gate in linky-core/src/react/migrations/AGENTS.md
import { Schema } from "effect";
import React from "react";
import {
  dedupeNostrMessagesByPriority,
  getLocalNostrMessageClientKey,
  getLocalNostrMessageRumorKey,
} from "../../lib/messageHelpers";
import { normalizeLegacyLocalMessage } from "../../lib/messageRows";
import type { KeyValuePort } from "../../platform/ports";
import type { ChatWrites } from "../../state/messages/chatWrites";
import type { LocalNostrMessage } from "../../types/appTypes";
import { LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX } from "../../utils/constants";
import { UnknownRecord } from "../../utils/schema";
import { readKvJson } from "../../utils/storage";
import { trimString } from "../../utils/validation";

const MESSAGE_MIGRATION_VERSION = 1;

const toMessageStatus = (value: unknown): "pending" | "sent" =>
  trimString(value) === "pending" ? "pending" : "sent";

const migrationKeyForOwner = (ownerId: string): string =>
  `linky.messages_evolu_migrated_v${MESSAGE_MIGRATION_VERSION}:${ownerId}`;

const LEGACY_MESSAGES_KEY_PREFIX = `${LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX}.`;
const OVERLAY_KEY_INFIX = ".overlay.";

/** The pre-Evolu message stores still on this device, keyed by the owner they were written for. */
const legacyLocalMessageOwnerIds = (kv: KeyValuePort): string[] =>
  kv
    .keys()
    .filter(
      (key) =>
        key.startsWith(LEGACY_MESSAGES_KEY_PREFIX) &&
        !key.includes(OVERLAY_KEY_INFIX),
    )
    .map((key) => key.slice(LEGACY_MESSAGES_KEY_PREFIX.length))
    .filter(Boolean);

/**
 * Stores the messages pre-Evolu releases kept in `localStorage` once the
 * account is hydrated and its message rows read, skipping those already
 * stored, then deletes each legacy store.
 */
export const useLegacyLocalMessagesImport = ({
  chatWrites,
  hydrated,
  kv,
  loadedMessageRows,
  nostrMessagesLocal,
}: {
  readonly chatWrites: Pick<ChatWrites, "storeMessage">;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  /** Null until the first read answers, so the import cannot duplicate rows it has not seen yet. */
  readonly loadedMessageRows: unknown;
  readonly nostrMessagesLocal: ReadonlyArray<LocalNostrMessage>;
}): void => {
  const legacyImportDoneRef = React.useRef(false);

  React.useEffect(() => {
    if (!hydrated || loadedMessageRows === null || legacyImportDoneRef.current)
      return;
    legacyImportDoneRef.current = true;

    const existingMessages = dedupeNostrMessagesByPriority(nostrMessagesLocal);
    const seenWrapIds = new Set<string>();
    const seenClientKeys = new Set<string>();
    const seenRumorKeys = new Set<string>();
    for (const existingMessage of existingMessages) {
      const wrapId = trimString(existingMessage.wrapId);
      if (wrapId) seenWrapIds.add(wrapId);
      const clientKey = getLocalNostrMessageClientKey(existingMessage);
      if (clientKey) seenClientKeys.add(clientKey);
      const rumorKey = getLocalNostrMessageRumorKey(existingMessage);
      if (rumorKey) seenRumorKeys.add(rumorKey);
    }

    for (const ownerKey of legacyLocalMessageOwnerIds(kv)) {
      const migrationKey = migrationKeyForOwner(ownerKey);
      const storageKey = `${LEGACY_MESSAGES_KEY_PREFIX}${ownerKey}`;
      if (kv.getItem(migrationKey) !== "1") {
        const legacyMessages = dedupeNostrMessagesByPriority(
          readKvJson(kv, storageKey, Schema.Array(UnknownRecord), [])
            .map(normalizeLegacyLocalMessage)
            .filter((message): message is LocalNostrMessage =>
              Boolean(message),
            ),
        );
        for (const legacyMessage of legacyMessages) {
          const wrapId = trimString(legacyMessage.wrapId);
          const clientKey = getLocalNostrMessageClientKey(legacyMessage);
          const rumorKey = getLocalNostrMessageRumorKey(legacyMessage);
          if (wrapId && seenWrapIds.has(wrapId)) continue;
          if (clientKey && seenClientKeys.has(clientKey)) continue;
          if (rumorKey && seenRumorKeys.has(rumorKey)) continue;
          if (
            !chatWrites.storeMessage({
              ...legacyMessage,
              status: toMessageStatus(legacyMessage.status),
            })
          )
            continue;
          if (wrapId) seenWrapIds.add(wrapId);
          if (clientKey) seenClientKeys.add(clientKey);
          if (rumorKey) seenRumorKeys.add(rumorKey);
        }
        kv.setItem(migrationKey, "1");
      }
      kv.removeItem(storageKey);
    }
  }, [chatWrites, hydrated, kv, loadedMessageRows, nostrMessagesLocal]);
};

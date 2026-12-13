// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import { isRumorId } from "@linky-fit/linkstr";
import {
  createId,
  MessageId,
  nostrMessageIdFor,
  type UnknownSenderMessageInsert,
} from "@linky-fit/linksync";
import { LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX } from "../utils/constants";
import { trimString } from "../utils/validation";
import { readUnknownContactIdPubkey } from "./contactIdentity";
import {
  normalizeLegacyLocalMessage,
  toUnknownSenderWriteRow,
} from "./messageRows";
export const unknownSenderOverlayKey = (ownerId: string): string =>
  `${LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX}.overlay.${ownerId}`;
export const overlayRowsToImport = (
  overlay: ReadonlyArray<Record<string, unknown>>,
  isBlockedPubkey: (pubkey: string) => boolean,
): ReadonlyArray<UnknownSenderMessageInsert> =>
  overlay.flatMap((entry) => {
    const m = normalizeLegacyLocalMessage(entry);
    const pk = m && readUnknownContactIdPubkey(m.contactId);
    if (!m || !pk || isBlockedPubkey(pk)) return [];
    const rid = trimString(m.rumorId);
    const stored = MessageId.fromUnknown(m.id);
    const id = isRumorId(rid)
      ? nostrMessageIdFor(rid)
      : stored.ok
        ? stored.value
        : createId<"Message">();
    const row = toUnknownSenderWriteRow(id, pk, m, m.wrapId);
    return row ? [row] : [];
  });

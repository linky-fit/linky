// removal gate in linky-core/src/react/migrations/AGENTS.md
import { Schema } from "effect";
import { useEffect, useRef } from "react";
import * as mh from "../../lib/messageHelpers";
import { normalizeLegacyLocalMessage as norm } from "../../lib/messageRows";
import type { KeyValuePort } from "../../platform/ports";
import type { ChatWrites } from "../../state/messages/chatWrites";
import type { LocalNostrMessage as Msg } from "../../types/appTypes";
import { LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX as PFX } from "../../utils/constants";
import { UnknownRecord } from "../../utils/schema";
import { readKvJson } from "../../utils/storage";
import { trimString } from "../../utils/validation";
import { useLatest } from "../useLatest";

const PREFIX = `${PFX}.`;
const keysOf = (m: Msg) =>
  [
    trimString(m.wrapId),
    mh.getLocalNostrMessageClientKey(m),
    mh.getLocalNostrMessageRumorKey(m),
  ].flatMap((v, i) => (v ? [`${i}:${v}`] : []));
export const useLegacyLocalMessagesImport = (p: {
  readonly chatWrites: Pick<ChatWrites, "storeMessage">;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly loadedMessageRows: unknown;
  readonly nostrMessagesLocal: readonly Msg[];
}) => {
  const ref = useLatest(p);
  const done = useRef(false);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || c.loadedMessageRows === null || done.current) return;
    done.current = true;
    const seen = new Set(
      mh.dedupeNostrMessagesByPriority(c.nostrMessagesLocal).flatMap(keysOf),
    );
    for (const key of c.kv.keys()) {
      if (!key.startsWith(PREFIX) || key.includes(".overlay.")) continue;
      const owner = key.slice(PREFIX.length);
      if (!owner) continue;
      const migKey = `linky.messages_evolu_migrated_v1:${owner}`;
      if (c.kv.getItem(migKey) !== "1") {
        const raw = readKvJson(c.kv, key, Schema.Array(UnknownRecord), []);
        const legacy = mh.dedupeNostrMessagesByPriority(
          raw.map(norm).filter((m): m is Msg => Boolean(m)),
        );
        for (const m of legacy) {
          const ks = keysOf(m);
          if (ks.some((k) => seen.has(k))) continue;
          const status =
            trimString(m.status) === "pending" ? "pending" : "sent";
          if (c.chatWrites.storeMessage({ ...m, status }))
            ks.forEach((k) => seen.add(k));
        }
        c.kv.setItem(migKey, "1");
      }
      c.kv.removeItem(key);
    }
  }, [p.hydrated, p.loadedMessageRows, ref]);
};

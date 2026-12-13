// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import type { UnknownSendersRepository } from "@linky-fit/linksync";
import { Effect, Schema } from "effect";
import { useEffect, useRef } from "react";
import { isBlockedPubkey } from "../../lib/blockList";
import { runWrite } from "../../lib/storeWrite";
import * as mig from "../../lib/unknownSenderOverlayMigration";
import type { KeyValuePort } from "../../platform/ports";
import { UnknownRecord } from "../../utils/schema";
import { readKvJson } from "../../utils/storage";
import { emitInspector } from "../helpers";
import { useLatest } from "../useLatest";

export const useUnknownSenderOverlayMigration = (p: {
  readonly appOwnerId: string | null;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly unknownSenders: Pick<UnknownSendersRepository, "insertIfAbsent">;
}) => {
  const ref = useLatest(p);
  const started = useRef<string | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || !c.appOwnerId || started.current === c.appOwnerId)
      return;
    const key = mig.unknownSenderOverlayKey(c.appOwnerId);
    if (c.kv.getItem(key) === null) return;
    started.current = c.appOwnerId;
    const raw = readKvJson(c.kv, key, Schema.Array(UnknownRecord), []);
    const rows = mig.overlayRowsToImport(raw, (pk) =>
      isBlockedPubkey(c.kv, pk),
    );
    let imported = 0;
    const fx = Effect.forEach(
      rows,
      (r) =>
        Effect.map(c.unknownSenders.insertIfAbsent(r), (w) => {
          if (w) imported += 1;
        }),
      { discard: true },
    );
    void runWrite(fx).then((out) => {
      if (!out.ok) {
        started.current = null;
        return;
      }
      c.kv.removeItem(key);
      emitInspector({
        channel: "evolu.migration",
        tag: "UnknownSenderOverlayImported",
        summary: `Imported ${imported} of ${rows.length} unknown-sender messages from this device's overlay`,
        links: {
          message: rows.map((r) => r.id),
          pubkey: [...new Set(rows.map((r) => r.peerPubkey))],
        },
        payload: { overlay: rows.length, imported },
      });
    });
  }, [p.appOwnerId, p.hydrated, ref]);
};

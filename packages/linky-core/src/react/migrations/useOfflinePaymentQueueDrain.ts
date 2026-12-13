// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import { Schema } from "effect";
import { useEffect, useRef } from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { KeyValuePort } from "../../platform/ports";
import type { UpdateLocalNostrMessage } from "../../types/appTypes";
import * as C from "../../utils/constants";
import { UnknownRecord } from "../../utils/schema";
import { readKvJson } from "../../utils/storage";
import { trimString } from "../../utils/validation";
import { useLatest } from "../useLatest";

export const useOfflinePaymentQueueDrain = (p: {
  readonly appOwnerId: string | null;
  readonly failedNotice: string;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly updateLocalNostrMessage: UpdateLocalNostrMessage;
  readonly withTabLock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
}) => {
  const ref = useLatest(p);
  const started = useRef<string | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || !c.appOwnerId || started.current === c.appOwnerId)
      return;
    started.current = c.appOwnerId;
    const key = `${C.LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX}.${c.appOwnerId}`;
    const take = async () => {
      if (c.kv.getItem(key) === null) return [];
      const rows = readKvJson(c.kv, key, Schema.Array(UnknownRecord), []);
      c.kv.removeItem(key);
      return rows.flatMap((e) => trimString(e.messageId) || []);
    };
    void c.withTabLock(C.LOCAL_PENDING_PAYMENTS_LOCK, take).then((ids) => {
      if (!ids.length) return;
      const patch = {
        content: c.failedNotice,
        status: "sent" as const,
        localOnly: true,
      };
      ids.forEach((id) => void c.updateLocalNostrMessage(id, patch));
      const summary = `Dropped ${ids.length} payments an older release queued offline`;
      reportAppLog({
        tag: "payment.offlineQueueDropped",
        summary,
        links: { message: ids },
        payload: { dropped: ids.length },
      });
    });
  }, [p.appOwnerId, p.hydrated, ref]);
};

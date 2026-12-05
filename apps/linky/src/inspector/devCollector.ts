import type { InspectorRow } from "@linky-fit/linky-core/inspector/inspector";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";

const FLUSH_DELAY_MS = 250;
const MAX_PENDING_ROWS = 1_000;
const FAILURE_BACKOFF_MS = 5_000;

/**
 * Posts rows to the dev server's collector (scripts/dev.ts), in batches.
 * Rows hold decrypted plaintext, so only development builds have it.
 */
export const makeDevCollector = (send: typeof fetch = fetch) => {
  const pending: InspectorRow[] = [];
  let client = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoffUntil = 0;

  const flush = (): void => {
    timer = null;
    if (pending.length === 0) return;
    if (Date.now() < backoffUntil) {
      schedule();
      return;
    }
    const rows = pending.splice(0);
    void send(INSPECTOR_REPORT_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client, rows }),
      keepalive: true,
    }).catch(() => {
      // Served without the collector: drop the batch instead of buffering forever.
      backoffUntil = Date.now() + FAILURE_BACKOFF_MS;
    });
  };
  const schedule = (): void => {
    timer ??= setTimeout(flush, FLUSH_DELAY_MS);
  };

  return (clientId: string, rows: ReadonlyArray<InspectorRow>): void => {
    client = clientId;
    pending.push(...rows);
    if (pending.length > MAX_PENDING_ROWS)
      pending.splice(0, pending.length - MAX_PENDING_ROWS);
    schedule();
  };
};

export type DevCollector = ReturnType<typeof makeDevCollector>;

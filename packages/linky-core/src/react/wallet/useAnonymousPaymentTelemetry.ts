import {
  ClientId,
  decodeNpub,
  OutboxRef,
  PaymentTelemetryDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Exit, Schema } from "effect";
import React from "react";
import { isLocalPaymentTelemetryEvent } from "../../lib/paymentTelemetry";
import { platformAtom } from "../../state/platform";
import type { LocalPaymentTelemetryEvent } from "../../types/appTypes";
import {
  LOCAL_PENDING_PAYMENT_TELEMETRY_LOCK_STORAGE_KEY_PREFIX,
  LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX,
  PAYMENT_ANALYTICS_RECIPIENT_NPUB,
} from "../../utils/constants";
import { readKvJson, writeKvJson } from "../../utils/storage";
import { useOwnerStorage } from "./useWalletStorage";

const PAYMENT_TELEMETRY_FLUSH_INTERVAL_MS = 45_000;
const MAX_ITEMS_PER_FLUSH = 10;
const isClientId = Schema.is(ClientId);
const isUnixSeconds = Schema.is(UnixSeconds);

/** Runs `fn` while no other tab of the device holds `key`; rejects when it could not take it. */
export type PaymentTelemetryLease = <T>(
  key: string,
  fn: () => Promise<T>,
) => Promise<T>;

export const toPaymentTelemetryDraft = (
  item: LocalPaymentTelemetryEvent,
): PaymentTelemetryDraft | null => {
  if (!isClientId(item.id) || !isUnixSeconds(item.createdAtSec)) return null;
  return new PaymentTelemetryDraft({
    id: item.id,
    createdAtSec: item.createdAtSec,
    direction: item.direction,
    status: item.status,
    method: item.method,
    phase: item.phase,
    paymentType: item.paymentType ?? null,
    mint: item.mint,
    amountBucket: item.amountBucket,
    feeBucket: item.feeBucket,
    errorCode: item.errorCode,
    errorDetail: item.errorDetail,
    appHost: item.appHost ?? null,
    devicePlatform: item.devicePlatform ?? null,
    appRuntime: item.appRuntime ?? null,
    appVersion: item.appVersion,
  });
};

/**
 * Payment events wait in the owner's device-local queue (`paymentLog`) until
 * this hands them to the outbox, which owns delivery and retries from then
 * on: at mount, every 45 s and each time the device comes online. The lease
 * keeps two tabs from enqueueing the same event, as the outbox does not
 * dedupe across tabs.
 */
export const useAnonymousPaymentTelemetry = ({
  online,
  withLease,
}: {
  readonly online: boolean;
  readonly withLease: PaymentTelemetryLease;
}): void => {
  const { kv } = useAtomValue(platformAtom);
  const ownerStorage = useOwnerStorage();
  const { enqueuePaymentTelemetry } = useLinkstrCommands();
  const flushRef = React.useRef<Promise<void> | null>(null);

  const flushQueue = React.useCallback(async () => {
    if (flushRef.current) return;
    const storageKey = ownerStorage.key(
      LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX,
    );
    const readQueue = () =>
      readKvJson(kv, storageKey, Schema.Array(Schema.Unknown), []).filter(
        isLocalPaymentTelemetryEvent,
      );
    if (readQueue().length === 0) return;

    const run = withLease(
      ownerStorage.key(LOCAL_PENDING_PAYMENT_TELEMETRY_LOCK_STORAGE_KEY_PREFIX),
      async () => {
        const pending = readQueue();
        if (pending.length === 0) return;
        const recipient = decodeNpub(PAYMENT_ANALYTICS_RECIPIENT_NPUB);
        if (!recipient) return;
        const handled = new Set<string>();

        for (const item of pending.slice(0, MAX_ITEMS_PER_FLUSH)) {
          const draft = toPaymentTelemetryDraft(item);
          if (draft === null) {
            handled.add(item.id); // unencodable: it can never be sent
            continue;
          }
          const outcome = await enqueuePaymentTelemetry({
            draft,
            recipient,
            ref: OutboxRef.make(`telemetry:${item.id}`),
          });
          if (Exit.isSuccess(outcome)) handled.add(item.id);
        }

        // Read again: a payment may have queued an event while the outbox was awaited.
        writeKvJson(
          kv,
          storageKey,
          readQueue().filter((item) => !handled.has(item.id)),
        );
      },
    )
      .catch(() => {
        // The lease was not free in time; the next interval or online event retries.
      })
      .finally(() => {
        flushRef.current = null;
      });
    flushRef.current = run;
    await run;
  }, [enqueuePaymentTelemetry, kv, ownerStorage, withLease]);

  React.useEffect(() => {
    void flushQueue();
    const intervalId = setInterval(() => {
      void flushQueue();
    }, PAYMENT_TELEMETRY_FLUSH_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [flushQueue]);

  React.useEffect(() => {
    if (online) void flushQueue();
  }, [flushQueue, online]);
};

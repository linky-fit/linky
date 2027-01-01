import type { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import {
  BankPaymentOfferSpdRecord,
  BankPaymentResolution,
  isLiveSpdRecord,
  type BankPaymentOfferStorage,
} from "@linky-fit/linky-core/lib/bankPaymentOfferStorage";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  BankPaymentOfferStaggerRecord,
  isBankPaymentOfferStaggerRecordExpired,
} from "@linky-fit/proxy-payment";
import { Option, Schema } from "effect";

const SPD_KEY_PREFIX = "linky.bank_payment_offer_spd_record.v1";
const STAGGER_KEY_PREFIX = "linky.bank_payment_offer_stagger.v1";

const spdKey = (offerId: BankOfferId) =>
  `${SPD_KEY_PREFIX}.${encodeURIComponent(offerId)}`;
const staggerKey = (offerId: BankOfferId) =>
  `${STAGGER_KEY_PREFIX}.${encodeURIComponent(offerId)}`;

const decodeSpdRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(BankPaymentOfferSpdRecord),
);
const decodeStaggerRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(BankPaymentOfferStaggerRecord),
);
const encodeStaggerRecord = Schema.encodeSync(
  Schema.fromJsonString(BankPaymentOfferStaggerRecord),
);

// The stagger queue is best effort, as on the web, where its localStorage access swallows failures.
const attempt = <A>(run: () => A, fallback: A): A => {
  try {
    return run();
  } catch {
    return fallback;
  }
};

/**
 * The offer storage of one JS context over a synchronous key-value store
 * whose writes are committed when they return (SQLite on the phones). Every
 * read-modify-write runs without yielding, so nothing else interleaves.
 */
export const makeKvBankPaymentOfferStorage = (
  storage: SyncStorage,
): BankPaymentOfferStorage => {
  const held = new Set<string>();
  const minimized = new Set<string>();

  const readSpd = (key: string) =>
    Option.getOrNull(decodeSpdRecord(storage.getItem(key)));

  /** Live records of `ownerPubkey`; expired and unreadable ones are deleted. */
  const readSpdRecords = (ownerPubkey: string) => {
    const nowSec = nowSeconds();
    return storage.keys().flatMap((key) => {
      if (!key.startsWith(`${SPD_KEY_PREFIX}.`)) return [];
      const record = readSpd(key);
      if (!record || !isLiveSpdRecord(record, nowSec)) {
        storage.removeItem(key);
        return [];
      }
      return record.ownerPubkey === ownerPubkey ? [record] : [];
    });
  };

  const readStagger = (key: string) =>
    Option.getOrNull(decodeStaggerRecord(storage.getItem(key)));

  const rememberStagger = (record: BankPaymentOfferStaggerRecord) => {
    if (record.pending.length === 0) return;
    attempt(
      () =>
        storage.setItem(
          staggerKey(record.offerId),
          encodeStaggerRecord(record),
        ),
      undefined,
    );
  };
  const forgetStagger = (offerId: BankOfferId) =>
    attempt(() => storage.removeItem(staggerKey(offerId)), undefined);

  return {
    resolution: async (owner, id, change) => {
      const key = `linky.proxyPaymentResolution.${owner}.${id}`;
      const raw = storage.getItem(key);
      const current =
        raw === null
          ? null
          : Schema.decodeUnknownSync(
              Schema.fromJsonString(BankPaymentResolution),
            )(raw);
      const next = change ? change(current) : current;
      if (change && next && next !== current)
        storage.setItem(key, JSON.stringify(next));
      return next;
    },
    canLockAcrossTabs: () => true,
    withLeaseLock: async ({ key, fn }) => {
      if (held.has(key)) throw new Error(`Lock is held: ${key}`);
      held.add(key);
      try {
        return await fn();
      } finally {
        held.delete(key);
      }
    },
    rememberBankPaymentOfferSpdPayload: async (args) => {
      const spdPayload = args.spdPayload.trim();
      if (!spdPayload) return;
      const record: BankPaymentOfferSpdRecord = {
        offerId: args.offerId,
        createdAtSec: nowSeconds(),
        ownerPubkey: args.ownerPubkey,
        ...(args.singleTabRiskAccepted ? { singleTabRiskAccepted: true } : {}),
        spdPayload,
      };
      storage.setItem(spdKey(args.offerId), JSON.stringify(record));
    },
    readBankPaymentOfferSpdRecord: async (args) =>
      readSpdRecords(args.ownerPubkey).find(
        (record) => record.offerId === args.offerId,
      ) ?? null,
    readBankPaymentOfferIdsForSpdPayload: async (args) =>
      readSpdRecords(args.ownerPubkey).flatMap((record) =>
        record.spdPayload === args.spdPayload ? [record.offerId] : [],
      ),
    reserveBankPaymentOfferBankDetails: async (args) => {
      const record = readSpd(spdKey(args.offerId));
      if (
        !record ||
        record.ownerPubkey !== args.ownerPubkey ||
        !isLiveSpdRecord(record, nowSeconds())
      )
        return false;
      if (record.pin) return record.pin.peer === args.peer;
      storage.setItem(
        spdKey(args.offerId),
        JSON.stringify({
          ...record,
          pin: { delivered: false, peer: args.peer },
        }),
      );
      return true;
    },
    markBankPaymentOfferBankDetailsDelivered: async (args) => {
      const record = readSpd(spdKey(args.offerId));
      if (record?.pin?.peer !== args.peer) return;
      storage.setItem(
        spdKey(args.offerId),
        JSON.stringify({
          ...record,
          pin: { delivered: true, peer: args.peer },
        }),
      );
    },
    forgetBankPaymentOfferSpdPayloads: async (offerIds) => {
      for (const offerId of offerIds) storage.removeItem(spdKey(offerId));
    },
    readBankPaymentOfferStaggerRecords: (ownerPubkey: Pubkey) => {
      const nowSec = nowSeconds();
      return attempt(storage.keys, []).flatMap((key) => {
        if (!key.startsWith(`${STAGGER_KEY_PREFIX}.`)) return [];
        const record = attempt(() => readStagger(key), null);
        if (!record || isBankPaymentOfferStaggerRecordExpired(record, nowSec)) {
          attempt(() => storage.removeItem(key), undefined);
          return [];
        }
        return record.ownerPubkey === ownerPubkey ? [record] : [];
      });
    },
    rememberBankPaymentOfferStaggerQueue: rememberStagger,
    forgetBankPaymentOfferStaggerQueue: forgetStagger,
    removeBankPaymentOfferStaggerRecipients: (offerId, peers) => {
      const record = attempt(() => readStagger(staggerKey(offerId)), null);
      if (!record) return;
      const pending = record.pending.filter(
        (recipient) => !peers.includes(recipient.peer),
      );
      if (pending.length === 0) forgetStagger(offerId);
      else rememberStagger({ ...record, pending });
    },
    isBankPaymentOfferMinimized: (chatId, offerId) =>
      minimized.has(`${chatId}\n${offerId}`),
    setBankPaymentOfferMinimized: (chatId, offerId, isMinimized) => {
      if (isMinimized) minimized.add(`${chatId}\n${offerId}`);
      else minimized.delete(`${chatId}\n${offerId}`);
    },
  };
};

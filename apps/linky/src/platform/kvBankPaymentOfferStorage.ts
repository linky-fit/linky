import type { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import {
  BankPaymentOfferSpdRecord,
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

const SPD_PFX = "linky.bank_payment_offer_spd_record.v1";
const STAG_PFX = "linky.bank_payment_offer_stagger.v1";
const keyOf = (p: string, id: BankOfferId) => `${p}.${encodeURIComponent(id)}`;
const decSpd = Schema.decodeUnknownOption(
  Schema.fromJsonString(BankPaymentOfferSpdRecord),
);
const decStag = Schema.decodeUnknownOption(
  Schema.fromJsonString(BankPaymentOfferStaggerRecord),
);
const encStag = Schema.encodeSync(
  Schema.fromJsonString(BankPaymentOfferStaggerRecord),
);
const tryOr = <A>(fn: () => A, fb: A): A => {
  try {
    return fn();
  } catch {
    return fb;
  }
};

export const buildSpdRecord = (a: {
  offerId: BankOfferId;
  ownerPubkey: string;
  singleTabRiskAccepted?: boolean;
  spdPayload: string;
}): BankPaymentOfferSpdRecord | null => {
  const spdPayload = a.spdPayload.trim();
  return spdPayload
    ? {
        offerId: a.offerId,
        createdAtSec: nowSeconds(),
        ownerPubkey: a.ownerPubkey,
        ...(a.singleTabRiskAccepted ? { singleTabRiskAccepted: true } : {}),
        spdPayload,
      }
    : null;
};

export const makeStaggerStorage = (
  s: Pick<SyncStorage, "getItem" | "setItem" | "removeItem" | "keys">,
) => {
  const read = (k: string) =>
    tryOr(() => Option.getOrNull(decStag(s.getItem(k))), null);
  const remember = (r: BankPaymentOfferStaggerRecord) =>
    r.pending.length > 0 &&
    tryOr(() => s.setItem(keyOf(STAG_PFX, r.offerId), encStag(r)), undefined);
  const forget = (id: BankOfferId) =>
    tryOr(() => s.removeItem(keyOf(STAG_PFX, id)), undefined);
  return {
    readBankPaymentOfferStaggerRecords: (owner: Pubkey) => {
      const now = nowSeconds();
      return tryOr(() => s.keys(), []).flatMap((k) => {
        if (!k.startsWith(`${STAG_PFX}.`)) return [];
        const r = read(k);
        if (!r || isBankPaymentOfferStaggerRecordExpired(r, now)) {
          tryOr(() => s.removeItem(k), undefined);
          return [];
        }
        return r.ownerPubkey === owner ? [r] : [];
      });
    },
    rememberBankPaymentOfferStaggerQueue: (r: BankPaymentOfferStaggerRecord) =>
      void remember(r),
    forgetBankPaymentOfferStaggerQueue: (id: BankOfferId) => void forget(id),
    removeBankPaymentOfferStaggerRecipients: (
      id: BankOfferId,
      peers: readonly Pubkey[],
    ) => {
      const r = read(keyOf(STAG_PFX, id));
      if (!r) return;
      const pending = r.pending.filter((x) => !peers.includes(x.peer));
      if (pending.length === 0) forget(id);
      else remember({ ...r, pending });
    },
  };
};

export const makeKvBankPaymentOfferStorage = (
  storage: SyncStorage,
): BankPaymentOfferStorage => {
  const held = new Set<string>();
  const min = new Set<string>();
  const readSpd = (k: string) => Option.getOrNull(decSpd(storage.getItem(k)));
  const readLive = (owner: string) => {
    const now = nowSeconds();
    return storage.keys().flatMap((k) => {
      if (!k.startsWith(`${SPD_PFX}.`)) return [];
      const r = readSpd(k);
      if (!r || !isLiveSpdRecord(r, now)) {
        storage.removeItem(k);
        return [];
      }
      return r.ownerPubkey === owner ? [r] : [];
    });
  };
  return {
    ...makeStaggerStorage(storage),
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
    rememberBankPaymentOfferSpdPayload: async (a) => {
      const r = buildSpdRecord(a);
      if (r) storage.setItem(keyOf(SPD_PFX, a.offerId), JSON.stringify(r));
    },
    readBankPaymentOfferSpdRecord: async (a) =>
      readLive(a.ownerPubkey).find((r) => r.offerId === a.offerId) ?? null,
    readBankPaymentOfferIdsForSpdPayload: async (a) =>
      readLive(a.ownerPubkey).flatMap((r) =>
        r.spdPayload === a.spdPayload ? [r.offerId] : [],
      ),
    reserveBankPaymentOfferBankDetails: async (a) => {
      const r = readSpd(keyOf(SPD_PFX, a.offerId));
      if (
        !r ||
        r.ownerPubkey !== a.ownerPubkey ||
        !isLiveSpdRecord(r, nowSeconds())
      )
        return false;
      if (r.pin) return r.pin.peer === a.peer;
      storage.setItem(
        keyOf(SPD_PFX, a.offerId),
        JSON.stringify({ ...r, pin: { delivered: false, peer: a.peer } }),
      );
      return true;
    },
    markBankPaymentOfferBankDetailsDelivered: async (a) => {
      const r = readSpd(keyOf(SPD_PFX, a.offerId));
      if (r?.pin?.peer === a.peer)
        storage.setItem(
          keyOf(SPD_PFX, a.offerId),
          JSON.stringify({ ...r, pin: { delivered: true, peer: a.peer } }),
        );
    },
    forgetBankPaymentOfferSpdPayloads: async (ids) => {
      for (const id of ids) storage.removeItem(keyOf(SPD_PFX, id));
    },
    isBankPaymentOfferMinimized: (c, o) => min.has(`${c}\n${o}`),
    setBankPaymentOfferMinimized: (c, o, m) =>
      void min[m ? "add" : "delete"](`${c}\n${o}`),
  };
};

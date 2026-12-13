import { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import {
  BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX,
  BankPaymentOfferSpdRecord,
  isLiveSpdRecord,
  type BankPaymentOfferStorage,
} from "@linky-fit/linky-core/lib/bankPaymentOfferStorage";
import {
  NonBlankString,
  PositiveFiniteNumber,
} from "@linky-fit/linky-core/utils/schema";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  canLockAcrossTabs,
  inIdbStore,
  localStorageKv,
  safeLocalStorageGet,
  safeLocalStorageKeys,
  safeLocalStorageRemove,
  safeSessionStorageGet,
  safeSessionStorageRemove,
  safeSessionStorageSet,
  withLocalStorageLeaseLock,
} from "./browserStorage.web";
import {
  buildSpdRecord,
  makeStaggerStorage,
} from "./kvBankPaymentOfferStorage";

const isBankOfferId = Schema.is(BankOfferId);
const isPubkey = Schema.is(Pubkey);
const LEGACY_SPD_PREFIX = "linky.bank_payment_offer_spd.v1";
const minKey = (c: string, o: string) =>
  `linky.bank_payment_offer_minimized.v1.${encodeURIComponent(c)}.${encodeURIComponent(o)}`;
const decodeSpd = Schema.decodeUnknownOption(BankPaymentOfferSpdRecord);
const decodeLegacy = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      createdAtSec: PositiveFiniteNumber,
      ownerPubkey: Schema.String,
      sentCandidateKeys: Schema.Array(Schema.String),
      detailsSent: Schema.optional(Schema.Boolean),
      singleTabRiskAccepted: Schema.optional(Schema.Literal(true)),
      spdPayload: NonBlankString,
    }),
  ),
);

const inSpdStore = <A>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => () => A,
) =>
  inIdbStore("linky.bank_payment_offer_spd", "offers", mode, run, {
    keyPath: "offerId",
    durability: "strict",
  });

const fromLegacyKey = (key: string): BankPaymentOfferSpdRecord | null => {
  const offerId = decodeURIComponent(key.slice(LEGACY_SPD_PREFIX.length + 1));
  const legacy = Option.getOrNull(decodeLegacy(safeLocalStorageGet(key)));
  if (!legacy || !isBankOfferId(offerId)) return null;
  const { detailsSent, sentCandidateKeys, ...fields } = legacy;
  const [cand] = sentCandidateKeys;
  if (cand === undefined) return { ...fields, offerId };
  const peer = cand.slice(offerId.length + 1);
  return isPubkey(peer)
    ? { ...fields, offerId, pin: { delivered: detailsSent !== false, peer } }
    : null;
};

const readSpdRecords = async (ownerPubkey: string) => {
  const legacy = safeLocalStorageKeys()
    .filter((k) => k.startsWith(`${LEGACY_SPD_PREFIX}.`))
    .map((key) => ({ key, record: fromLegacyKey(key) }));
  const nowSec = nowSeconds();
  const records = await inSpdStore("readwrite", (s) => {
    for (const { record } of legacy) if (record) s.put(record);
    const live: BankPaymentOfferSpdRecord[] = [];
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const rec = Option.getOrNull(decodeSpd(c.value));
      if (rec && isLiveSpdRecord(rec, nowSec)) live.push(rec);
      else c.delete();
      c.continue();
    };
    return () => live;
  });
  for (const { key } of legacy) safeLocalStorageRemove(key);
  return records.filter((r) => r.ownerPubkey === ownerPubkey);
};

export const rememberBankPaymentOfferSpdPayload = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
  singleTabRiskAccepted?: boolean;
  spdPayload: string;
}): Promise<void> => {
  const rec = buildSpdRecord(args);
  if (rec) await inSpdStore("readwrite", (s) => (s.put(rec), () => undefined));
};

export const readBankPaymentOfferSpdRecord = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
}): Promise<BankPaymentOfferSpdRecord | null> =>
  (await readSpdRecords(args.ownerPubkey)).find(
    (r) => r.offerId === args.offerId,
  ) ?? null;

export const readBankPaymentOfferIdsForSpdPayload = async (args: {
  ownerPubkey: string;
  spdPayload: string;
}): Promise<BankOfferId[]> =>
  (await readSpdRecords(args.ownerPubkey)).flatMap((r) =>
    r.spdPayload === args.spdPayload ? [r.offerId] : [],
  );

export const reserveBankPaymentOfferBankDetails = async (args: {
  offerId: BankOfferId;
  ownerPubkey: string;
  peer: Pubkey;
}): Promise<boolean> => {
  const reserve = () =>
    inSpdStore("readwrite", (s) => {
      let pinned: Pubkey | null = null;
      const req = s.get(args.offerId);
      req.onsuccess = () => {
        const rec = Option.getOrNull(decodeSpd(req.result));
        if (
          !rec ||
          rec.ownerPubkey !== args.ownerPubkey ||
          !isLiveSpdRecord(rec, nowSeconds())
        )
          return;
        if (!rec.pin)
          s.put({ ...rec, pin: { delivered: false, peer: args.peer } });
        pinned = rec.pin?.peer ?? args.peer;
      };
      return () => pinned === args.peer;
    });
  if (canLockAcrossTabs())
    return navigator.locks.request(
      `${BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX}.recipient.${args.offerId}`,
      reserve,
    );
  return (
    (await readBankPaymentOfferSpdRecord(args))?.singleTabRiskAccepted ===
      true && reserve()
  );
};

export const markBankPaymentOfferBankDetailsDelivered = (args: {
  offerId: BankOfferId;
  peer: Pubkey;
}): Promise<void> =>
  inSpdStore("readwrite", (s) => {
    const req = s.get(args.offerId);
    req.onsuccess = () => {
      const rec = Option.getOrNull(decodeSpd(req.result));
      if (rec?.pin?.peer === args.peer)
        s.put({ ...rec, pin: { delivered: true, peer: args.peer } });
    };
    return () => undefined;
  });

export const forgetBankPaymentOfferSpdPayloads = async (
  offerIds: readonly BankOfferId[],
): Promise<void> => {
  if (offerIds.length > 0)
    await inSpdStore("readwrite", (s) => {
      for (const id of offerIds) s.delete(id);
      return () => undefined;
    });
};

export const webBankPaymentOfferStorage: BankPaymentOfferStorage = {
  ...makeStaggerStorage(localStorageKv),
  canLockAcrossTabs,
  withLeaseLock: withLocalStorageLeaseLock,
  rememberBankPaymentOfferSpdPayload,
  readBankPaymentOfferSpdRecord,
  readBankPaymentOfferIdsForSpdPayload,
  reserveBankPaymentOfferBankDetails,
  markBankPaymentOfferBankDetailsDelivered,
  forgetBankPaymentOfferSpdPayloads,
  isBankPaymentOfferMinimized: (c, o) =>
    safeSessionStorageGet(minKey(c, o)) === "1",
  setBankPaymentOfferMinimized: (c, o, min) =>
    min
      ? safeSessionStorageSet(minKey(c, o), "1")
      : safeSessionStorageRemove(minKey(c, o)),
};

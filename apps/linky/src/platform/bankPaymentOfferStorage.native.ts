import { deviceStorage } from "./deviceStorage.native";
import { makeKvBankPaymentOfferStorage } from "./kvBankPaymentOfferStorage";

/** The phone's offer storage, in the SQLite key-value table. */
export const bankPaymentOfferStorage =
  makeKvBankPaymentOfferStorage(deviceStorage);

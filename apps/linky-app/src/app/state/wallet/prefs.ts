import {
  LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY,
  PAY_WITH_CASHU_STORAGE_KEY,
  RECEIVE_METHOD_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import {
  getInitialLightningInvoiceAutoPayLimit,
  getInitialPayWithCashuEnabled,
  getInitialReceiveMethod,
} from "@linky-fit/linky-core/utils/storage";
import { kvSeededAtom } from "../platform";

/** How the topup QR asks to be paid. */
export const receiveMethodAtom = kvSeededAtom(
  getInitialReceiveMethod,
  (kv, method) => kv.setItem(RECEIVE_METHOD_STORAGE_KEY, method),
  { persistSeed: true },
);

/** Contacts with an npub are paid with cashu over messages; off leaves only Lightning. */
export const payWithCashuEnabledAtom = kvSeededAtom(
  getInitialPayWithCashuEnabled,
  (kv, enabled) => kv.setItem(PAY_WITH_CASHU_STORAGE_KEY, enabled ? "1" : "0"),
  { persistSeed: true },
);

/** Invoices and payment requests up to this amount are paid without asking. */
export const lightningInvoiceAutoPayLimitAtom = kvSeededAtom(
  getInitialLightningInvoiceAutoPayLimit,
  (kv, limit) =>
    kv.setItem(LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY, String(limit)),
  { persistSeed: true },
);

import {
  LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY,
  PAY_WITH_CASHU_STORAGE_KEY,
  RECEIVE_METHOD_STORAGE_KEY,
} from "../../utils/constants";
import {
  getInitialLightningInvoiceAutoPayLimit,
  getInitialPayWithCashuEnabled,
  getInitialReceiveMethod,
} from "../../utils/storage";
import { kvSeededAtom } from "../platform";
export const receiveMethodAtom = kvSeededAtom(
  getInitialReceiveMethod,
  (kv, method) => kv.setItem(RECEIVE_METHOD_STORAGE_KEY, method),
  { persistSeed: true },
);
export const payWithCashuEnabledAtom = kvSeededAtom(
  getInitialPayWithCashuEnabled,
  (kv, on) => kv.setItem(PAY_WITH_CASHU_STORAGE_KEY, on ? "1" : "0"),
  { persistSeed: true },
);
export const lightningInvoiceAutoPayLimitAtom = kvSeededAtom(
  getInitialLightningInvoiceAutoPayLimit,
  (kv, limit) =>
    kv.setItem(LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY, String(limit)),
  { persistSeed: true },
);

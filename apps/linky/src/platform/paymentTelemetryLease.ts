import type { PaymentTelemetryLease } from "@linky-fit/linky-core/react/wallet/useAnonymousPaymentTelemetry";
import { withLocalStorageLeaseLock } from "./browserStorage.web";

/** The localStorage lease the Vite releases took, so a tab of either build leaves the other's flush alone. */
export const paymentTelemetryLease: PaymentTelemetryLease = (key, fn) =>
  withLocalStorageLeaseLock({ key, fn });

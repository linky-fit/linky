import type { PaymentTelemetryLease } from "@linky-fit/linky-core/react/wallet/useAnonymousPaymentTelemetry";

/** A phone runs one JS context, so no other flush can hold the queue. */
export const paymentTelemetryLease: PaymentTelemetryLease = (_key, fn) => fn();

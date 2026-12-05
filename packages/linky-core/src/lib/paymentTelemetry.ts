import {
  classifyPaymentErrorCode,
  PaymentTelemetryPaymentType,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
export { classifyPaymentErrorCode } from "@linky-fit/linkstr";
import type { TelemetryDeviceFacts } from "../platform/ports";
import { normalizeMintUrl } from "../utils/mint";
import { makeLocalId } from "../utils/validation";
import type {
  LocalPaymentTelemetryEvent,
  LoggedPaymentEventParams,
  PaymentTelemetryMethod,
  PaymentTelemetryPhase,
  PaymentTelemetryStatus,
} from "../types/appTypes";

const AMOUNT_BUCKETS = [1, 10, 100, 1_000, 10_000, 100_000];
const FEE_BUCKETS = [1, 5, 10, 25, 100, 500];

const clampBucket = (value: number, buckets: readonly number[]): string => {
  for (const bucket of buckets) {
    if (value <= bucket) {
      return `lte_${bucket}`;
    }
  }

  const lastBucket = buckets.at(-1);
  return lastBucket ? `gt_${lastBucket}` : "unknown";
};

const bucketPositiveNumber = (
  value: number | null | undefined,
  buckets: readonly number[],
): string | null => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  return clampBucket(Math.floor(value), buckets);
};

const asTelemetryMethod = (
  value: LoggedPaymentEventParams["method"],
): PaymentTelemetryMethod => {
  switch (value) {
    case "cashu_chat":
    case "cashu_receive":
    case "cashu_restore":
    case "lightning_address":
    case "lightning_invoice":
      return value;
    default:
      return "unknown";
  }
};

const asTelemetryPhase = (
  value: LoggedPaymentEventParams["phase"],
): PaymentTelemetryPhase => {
  switch (value) {
    case "complete":
    case "invoice_fetch":
    case "melt":
    case "publish":
    case "receive":
    case "restore":
    case "swap":
      return value;
    default:
      return "unknown";
  }
};

export const normalizePaymentTelemetryErrorDetail = (
  value: string | null | undefined,
): string | null => {
  const text = (value ?? "").trim();
  if (!text) return null;
  return text.slice(0, 500);
};

export const normalizePaymentTelemetryMint = (
  value: string | null | undefined,
): string | null => {
  const normalized = normalizeMintUrl(value);
  if (!normalized) return null;
  return normalized.slice(0, 500);
};

const isDeclinedPaymentErrorCode = (value: string | null): boolean => {
  return value === "insufficient" || value === "invalid_amount";
};

export const normalizePaymentTelemetryStatus = (args: {
  error: string | null | undefined;
  status: PaymentTelemetryStatus;
}): PaymentTelemetryStatus => {
  if (args.status === "ok" || args.status === "declined") {
    return args.status;
  }

  const errorCode = classifyPaymentErrorCode(args.error);
  return isDeclinedPaymentErrorCode(errorCode) ? "declined" : "error";
};

/** Where a payment ran, as the anonymous telemetry reports it. */
export interface PaymentTelemetryContext extends TelemetryDeviceFacts {
  readonly appVersion: string;
}

export const createLocalPaymentTelemetryEvent = (
  event: LoggedPaymentEventParams,
  createdAtSec: number,
  context: PaymentTelemetryContext,
): LocalPaymentTelemetryEvent => {
  const errorCode = classifyPaymentErrorCode(event.error);

  return {
    id: makeLocalId(),
    createdAtSec,
    direction: event.direction,
    status: normalizePaymentTelemetryStatus({
      error: event.error,
      status: event.status,
    }),
    method: asTelemetryMethod(event.method),
    phase: asTelemetryPhase(event.phase),
    paymentType: event.paymentType ?? null,
    mint: normalizePaymentTelemetryMint(event.mint),
    amountBucket: bucketPositiveNumber(event.amount, AMOUNT_BUCKETS),
    feeBucket: bucketPositiveNumber(event.fee, FEE_BUCKETS),
    errorCode,
    errorDetail: normalizePaymentTelemetryErrorDetail(event.error),
    appHost: context.appHost,
    devicePlatform: context.devicePlatform,
    appRuntime: context.appRuntime,
    appVersion: context.appVersion,
  };
};

const LocalPaymentTelemetryEventSchema = Schema.Struct({
  id: Schema.String,
  createdAtSec: Schema.Number,
  direction: Schema.Literals(["in", "out"]),
  status: Schema.Literals(["declined", "error", "ok"]),
  method: Schema.Literals([
    "cashu_chat",
    "cashu_receive",
    "cashu_restore",
    "lightning_address",
    "lightning_invoice",
    "unknown",
  ]),
  phase: Schema.Literals([
    "complete",
    "invoice_fetch",
    "melt",
    "publish",
    "receive",
    "restore",
    "swap",
    "unknown",
  ]),
  paymentType: Schema.optional(Schema.NullOr(PaymentTelemetryPaymentType)),
  appVersion: Schema.String,
  appHost: Schema.optional(Schema.NullOr(Schema.String)),
  appRuntime: Schema.optional(
    Schema.NullOr(Schema.Literals(["native", "pwa", "web"])),
  ),
  devicePlatform: Schema.optional(
    Schema.NullOr(
      Schema.Literals([
        "android",
        "iphone",
        "ipad",
        "linux",
        "mac",
        "windows",
        "unknown",
      ]),
    ),
  ),
  mint: Schema.NullOr(Schema.String),
  amountBucket: Schema.NullOr(Schema.String),
  feeBucket: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.String),
  errorDetail: Schema.NullOr(Schema.String),
});

export const isLocalPaymentTelemetryEvent = (
  value: unknown,
): value is LocalPaymentTelemetryEvent =>
  Schema.is(LocalPaymentTelemetryEventSchema)(value);

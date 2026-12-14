import { parsePushEndpoint } from "./endpoint";
import type {
  CallRoute,
  NativePushSubscriptionData,
  NativeSubscribeRequestBody,
  NativeUnsubscribeRequestBody,
  OwnershipProofInput,
  ProofAction,
  RemindersRequestBody,
  SubscribeRequestBody,
  UnsubscribeRequestBody,
  WebPushSubscriptionData,
} from "./types";

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isRecord(
  value: unknown,
): value is Record<string | number | symbol, unknown> {
  return typeof value === "object" && value !== null;
}

function isHexString(value: string, length: number): boolean {
  const pattern = new RegExp(`^[a-f0-9]{${length}}$`);
  return pattern.test(value);
}

function readString(
  value: unknown,
  fieldName: string,
  status = 400,
  code = "invalid_request",
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestError(
      status,
      code,
      `${fieldName} must be a non-empty string`,
    );
  }
  return value;
}

function readOptionalString(value: unknown): string | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestError(
      400,
      "invalid_request",
      "Optional string fields must be non-empty when provided",
    );
  }
  return value;
}

function readStringWithMaxLength(
  value: unknown,
  fieldName: string,
  maxLength: number,
): string {
  const normalized = readString(value, fieldName);
  if (normalized.length > maxLength) {
    throw new RequestError(
      400,
      "invalid_request",
      `${fieldName} exceeds max length ${maxLength}`,
    );
  }
  return normalized;
}

function readBoolean(
  value: unknown,
  fieldName: string,
  fallback = false,
): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new RequestError(
      400,
      "invalid_request",
      `${fieldName} must be a boolean`,
    );
  }
  return value;
}

function readNumber(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RequestError(
      400,
      "invalid_request",
      `${fieldName} must be a number`,
    );
  }
  return value;
}

function readNullableNumber(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return readNumber(value, fieldName);
}

function readStringArray(value: unknown, fieldName: string): string[] {
  if (!Array.isArray(value)) {
    throw new RequestError(
      400,
      "invalid_request",
      `${fieldName} must be an array`,
    );
  }

  const out: string[] = [];
  for (const item of value) {
    out.push(readString(item, fieldName));
  }
  return out;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const value of values) {
    if (seen.has(value)) {
      continue;
    }
    seen.add(value);
    out.push(value);
  }

  return out;
}

export function readProofAction(value: unknown): ProofAction {
  if (value === undefined) {
    return "subscribe";
  }
  if (value === "subscribe" || value === "unsubscribe") {
    return value;
  }
  throw new RequestError(
    400,
    "invalid_request",
    "action must be either subscribe or unsubscribe",
  );
}

export function readPubkey(value: unknown, fieldName = "pubkey"): string {
  const pubkey = readString(value, fieldName);
  if (!isHexString(pubkey, 64)) {
    throw new RequestError(
      400,
      "invalid_request",
      `${fieldName} must be a 64-character lowercase hex pubkey`,
    );
  }
  return pubkey;
}

function readPushEndpoint(value: unknown): string {
  const endpoint = readString(value, "subscription.endpoint");
  try {
    parsePushEndpoint(endpoint);
  } catch {
    throw new RequestError(
      400,
      "invalid_endpoint",
      "Push endpoint must be a public HTTPS URL on port 443",
    );
  }
  return endpoint;
}

function readWebPushSubscription(value: unknown): WebPushSubscriptionData {
  if (!isRecord(value)) {
    throw new RequestError(
      400,
      "invalid_request",
      "subscription must be an object",
    );
  }

  const keysValue = value.keys;
  if (!isRecord(keysValue)) {
    throw new RequestError(
      400,
      "invalid_request",
      "subscription.keys must be an object",
    );
  }

  return {
    endpoint: readPushEndpoint(value.endpoint),
    expirationTime: readNullableNumber(
      value.expirationTime,
      "subscription.expirationTime",
    ),
    keys: {
      p256dh: readString(keysValue.p256dh, "subscription.keys.p256dh"),
      auth: readString(keysValue.auth, "subscription.keys.auth"),
    },
  };
}

const EXPO_PUSH_TOKEN_PATTERN = /^Expo(nent)?PushToken\[[^[\]\s]+\]$/;

function readNativePushSubscription(
  value: unknown,
): NativePushSubscriptionData {
  if (!isRecord(value)) {
    throw new RequestError(400, "invalid_request", "device must be an object");
  }

  const platform = readString(value.platform, "device.platform");
  if (platform !== "android" && platform !== "expo") {
    throw new RequestError(
      400,
      "invalid_request",
      "device.platform must be android or expo",
    );
  }

  const token = readStringWithMaxLength(value.token, "device.token", 4096);
  if (platform === "expo" && !EXPO_PUSH_TOKEN_PATTERN.test(token)) {
    throw new RequestError(
      400,
      "invalid_request",
      "device.token must be an Expo push token",
    );
  }

  if (value.dataOnly !== undefined && typeof value.dataOnly !== "boolean") {
    throw new RequestError(
      400,
      "invalid_request",
      "device.dataOnly must be a boolean",
    );
  }
  const device = {
    platform,
    token,
    dataOnly: value.dataOnly === true,
  } satisfies NativePushSubscriptionData;
  if (value.calls === undefined) return device;
  const calls = value.calls;
  if (
    platform !== "expo" ||
    !isRecord(calls) ||
    !Array.isArray(calls.digests) ||
    calls.digests.length > 800 ||
    !calls.digests.every(isHash) ||
    !(calls.voipToken === null
      ? device.dataOnly
      : typeof calls.voipToken === "string" &&
        /^[0-9a-f]{32,512}$/.test(calls.voipToken))
  )
    throw new RequestError(400, "invalid_request", "Invalid call registration");
  let route: CallRoute | undefined;
  const apns = calls.apns;
  if (apns !== undefined) {
    if (
      !calls.voipToken ||
      !isRecord(apns) ||
      (apns.bundle !== "fit.linky.app" &&
        apns.bundle !== "fit.linky.expo.dev") ||
      typeof apns.sandbox !== "boolean"
    )
      throw new RequestError(
        400,
        "invalid_request",
        "Invalid call destination",
      );
    route = { bundle: apns.bundle, sandbox: apns.sandbox };
  }
  return {
    ...device,
    calls: {
      ...(route ? { apns: route } : {}),
      digests: calls.digests,
      voipToken: typeof calls.voipToken === "string" ? calls.voipToken : null,
    },
  };
}

function readOwnershipProofs(value: unknown): OwnershipProofInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new RequestError(
      400,
      "invalid_request",
      "proofs must be a non-empty array",
    );
  }

  const out: OwnershipProofInput[] = [];
  for (const proofValue of value) {
    if (!isRecord(proofValue)) {
      throw new RequestError(
        400,
        "invalid_request",
        "Each proof must be an object",
      );
    }
    out.push({
      pubkey: readPubkey(proofValue.pubkey, "proof.pubkey"),
      event: proofValue.event,
    });
  }
  return out;
}

type RequestBody = Record<string | number | symbol, unknown>;

function readRequestBody(value: unknown): RequestBody {
  if (!isRecord(value)) {
    throw new RequestError(400, "invalid_request", "Body must be an object");
  }
  return value;
}

function readRecipientPubkeys(value: unknown): string[] {
  const recipientPubkeys = uniqueStrings(
    readStringArray(value, "recipientPubkeys").map((pubkey) =>
      readPubkey(pubkey, "recipientPubkeys[]"),
    ),
  );

  if (recipientPubkeys.length === 0) {
    throw new RequestError(
      400,
      "invalid_request",
      "recipientPubkeys must contain at least one pubkey",
    );
  }

  return recipientPubkeys;
}

function readOwnershipRequest(body: RequestBody): {
  recipientPubkeys: string[];
  proofs: OwnershipProofInput[];
} {
  return {
    recipientPubkeys: readRecipientPubkeys(body.recipientPubkeys),
    proofs: readOwnershipProofs(body.proofs),
  };
}

function readSubscribeRequestBase(body: RequestBody): {
  cleanupLegacySubscriptions: boolean;
  installationId: string | null;
  recipientPubkeys: string[];
  proofs: OwnershipProofInput[];
} {
  return {
    ...readOwnershipRequest(body),
    cleanupLegacySubscriptions: readBoolean(
      body.cleanupLegacySubscriptions,
      "cleanupLegacySubscriptions",
      false,
    ),
    installationId: readOptionalString(body.installationId),
  };
}

export function readSubscribeRequest(value: unknown): SubscribeRequestBody {
  const body = readRequestBody(value);
  return {
    ...readSubscribeRequestBase(body),
    subscription: readWebPushSubscription(body.subscription),
  };
}

export function readNativeSubscribeRequest(
  value: unknown,
): NativeSubscribeRequestBody {
  const body = readRequestBody(value);
  return {
    ...readSubscribeRequestBase(body),
    device: readNativePushSubscription(body.device),
  };
}

function readEndpointOrSubscriptionEndpoint(value: RequestBody): string {
  const endpoint = readOptionalString(value.endpoint);
  const subscriptionValue = value.subscription;

  if (subscriptionValue === undefined) {
    if (endpoint === null) {
      throw new RequestError(
        400,
        "invalid_request",
        "endpoint or subscription.endpoint is required",
      );
    }
    return endpoint;
  }

  const subscription = readWebPushSubscription(subscriptionValue);
  if (endpoint !== null && endpoint !== subscription.endpoint) {
    throw new RequestError(
      400,
      "invalid_request",
      "endpoint must match subscription.endpoint when both are provided",
    );
  }
  return subscription.endpoint;
}

const MAX_REMINDERS_PER_REQUEST = 256;

function readNotifyAtSecs(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new RequestError(
      400,
      "invalid_request",
      "notifyAtSecs must be an array",
    );
  }
  if (value.length > MAX_REMINDERS_PER_REQUEST) {
    throw new RequestError(
      400,
      "invalid_request",
      `notifyAtSecs exceeds max length ${MAX_REMINDERS_PER_REQUEST}`,
    );
  }
  const out = new Set<number>();
  for (const item of value) {
    const notifyAtSec = readNumber(item, "notifyAtSecs");
    if (!Number.isSafeInteger(notifyAtSec) || notifyAtSec <= 0) {
      throw new RequestError(
        400,
        "invalid_request",
        "notifyAtSecs must contain positive integer unix seconds",
      );
    }
    out.add(notifyAtSec);
  }
  return [...out].sort((a, b) => a - b);
}

export function readSingleOwner(value: unknown) {
  const body = readRequestBody(value);
  return {
    recipientPubkeys: [readPubkey(body.pubkey)],
    proofs: readOwnershipProofs(body.proofs),
  };
}

/** `{ pubkey, notifyAtSecs, proofs }`: the whole reminder set of one pubkey. */
export function readRemindersRequest(value: unknown): RemindersRequestBody {
  const body = readRequestBody(value);
  return {
    ...readSingleOwner(body),
    notifyAtSecs: readNotifyAtSecs(body.notifyAtSecs),
  };
}

export function readUnsubscribeRequest(value: unknown): UnsubscribeRequestBody {
  const body = readRequestBody(value);
  return {
    ...readOwnershipRequest(body),
    endpoint: readEndpointOrSubscriptionEndpoint(body),
  };
}

export function readNativeUnsubscribeRequest(
  value: unknown,
): NativeUnsubscribeRequestBody {
  const body = readRequestBody(value);
  return {
    ...readOwnershipRequest(body),
    token: readStringWithMaxLength(body.token, "token", 4096),
  };
}

const isHash = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

export function readCall(value: RequestBody, now: number) {
  const { key, callId, wrapId, expiresAt } = value;
  if (
    !isHash(key) ||
    !isHash(wrapId) ||
    typeof callId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      callId,
    ) ||
    typeof expiresAt !== "number" ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + 60
  )
    throw new RequestError(400, "invalid_request", "Invalid call wake");
  return {
    key,
    data: { type: "voice_call" as const, callId, wrapId, expiresAt },
  };
}

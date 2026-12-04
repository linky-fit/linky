/// <reference lib="es2020" />
/// <reference lib="dom" />
/// <reference lib="webworker" />

const SW_BUILD_TAG = "linky-sw-2026-08-14T00:00-linkstr-wrap-fetch";
const NOTIFICATION_OPEN_HASH_PARAM = "notificationOpen";
const RECURRING_REMINDER_TYPE = "recurring_reminder";

/** Where a tap lands: a reminder opens the wallet with its recurring payments, everything else the inbox. */
const notificationOpenRoute = (data: PushNotificationData): string =>
  data.type === RECURRING_REMINDER_TYPE ? "#wallet" : "#contacts";

import { buildPushNotificationTitle } from "@linky-fit/linky-core/lib/pushNotificationTitle";
import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";
import {
  identityFromNsec,
  NostrSecretKey,
  runLinkstr,
  WrapId,
  WrapInbox,
} from "@linky-fit/linkstr";
import type {
  AppMessageReceived,
  ChatMessageReceived,
  RelayUrl,
  WrapInboxEvent,
} from "@linky-fit/linkstr";
import { Effect, Schema } from "effect";
import {
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { ExpirationPlugin } from "workbox-expiration";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";
import { normalizePubkeyHex } from "@linky-fit/linky-core/lib/contactIdentity";
import { bankPaymentOfferMessageText } from "@linky-fit/proxy-payment";
import {
  operatorTransferUpdate,
  type OnchainOperator,
} from "@linky-fit/linky-core/lib/onchainOperator";
import { getOnchainTransferUpdateCopyForLanguage } from "@linky-fit/linky-core/lib/onchainTransferPushCopy";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import {
  getBankPaymentReimbursementCopyForLanguage,
  getChatAttachmentCopyForLanguage,
  getChatTextNotificationCopyForLanguage,
  getReceivedMoneyCopyForLanguage,
  getRecurringReminderCopyForLanguage,
} from "@linky-fit/linky-core/lib/cashuNotificationCopy";
import { getStoredPushContactName } from "./pushContactNamesStorage.web";
import { appendPushDebugLog, flushPushDebugLog } from "./pushDebugLog.web";
import { getStoredPushNsec } from "./pushNsecStorage.web";
import { readRecurringReminderNotes } from "./recurringReminderNotes.web";
import { PUSH_OUTCOME_MESSAGE_TYPE } from "./workerMessageTypes.web";

declare const self: ServiceWorkerGlobalScope;

/** What one app's build of the worker brings from its configuration. */
export interface ServiceWorkerConfig {
  /** The precache list, read in the entry: the dev server injects it only there. */
  readonly precacheManifest: Array<PrecacheEntry | string>;
  readonly readRelays: () => RelayUrl[];
  readonly allowInsecureLocalhostRelays: boolean;
  readonly onchainOperator: OnchainOperator | null;
  /** A tap focuses a running app and hands it the target by message, instead of navigating it. */
  readonly openInRunningAppByMessage?: boolean;
  /** Shows nothing for a push to an identity this device does not run. */
  readonly onlyOwnIdentity?: boolean;
  /** Tells the open pages what became of each push, for their inspector. */
  readonly reportPushOutcomes?: boolean;
}

let configured: ServiceWorkerConfig | null = null;

/** Each app's worker entry calls this while the worker script first runs, before any event. */
export const configureServiceWorker = (config: ServiceWorkerConfig): void => {
  configured = config;
  registerRoutes(config.precacheManifest);
};

const serviceWorkerConfig = (): ServiceWorkerConfig => {
  if (configured === null) throw new Error("Service worker not configured");
  return configured;
};

// The OS push-event deadline is short: a silent relay must not hold the
// wrap fetch past it.
const WRAP_FETCH_TIMEOUT_MS = 5000;

const isWrapId = Schema.is(WrapId);

interface PushNotificationData {
  createdAt?: number;
  notifyAtSec?: number;
  outerEventId?: string;
  recipientNpub?: string;
  recipientPubkey?: string;
  senderPubkey?: string;
  type?: string;
}

interface PushNotificationEnvelope {
  body?: string;
  data?: PushNotificationData;
  title?: string;
}

interface DecryptedPushMessage {
  body: string;
  isCashu: boolean;
  isPaymentNotice: boolean;
  /** Null keeps the sender out of the title and the tap, e.g. for on-chain transfer updates. */
  senderPub: string | null;
}

function readPushNotificationData(value: unknown): PushNotificationData {
  if (!isRecord(value)) {
    return {};
  }

  return {
    ...(typeof value.createdAt === "number" && Number.isFinite(value.createdAt)
      ? { createdAt: value.createdAt }
      : {}),
    ...(typeof value.notifyAtSec === "number" &&
    Number.isFinite(value.notifyAtSec)
      ? { notifyAtSec: value.notifyAtSec }
      : {}),
    ...(typeof value.outerEventId === "string" && value.outerEventId.trim()
      ? { outerEventId: value.outerEventId }
      : {}),
    ...(typeof value.recipientNpub === "string" && value.recipientNpub.trim()
      ? { recipientNpub: value.recipientNpub }
      : {}),
    ...(typeof value.recipientPubkey === "string" &&
    value.recipientPubkey.trim()
      ? { recipientPubkey: value.recipientPubkey }
      : {}),
    ...(typeof value.senderPubkey === "string" && value.senderPubkey.trim()
      ? { senderPubkey: value.senderPubkey }
      : {}),
    ...(typeof value.type === "string" && value.type.trim().length > 0
      ? { type: value.type }
      : {}),
  };
}

function buildNotificationOpenDetail(
  data: PushNotificationData,
): Record<string, unknown> {
  return {
    route: notificationOpenRoute(data),
    ...data,
  };
}

function buildNotificationOpenUrl(data: PushNotificationData): string {
  const params = new URLSearchParams({
    [NOTIFICATION_OPEN_HASH_PARAM]: JSON.stringify(
      buildNotificationOpenDetail(data),
    ),
  });
  return `/${notificationOpenRoute(data)}?${params.toString()}`;
}

async function postClientMessage(
  message: Record<string, unknown>,
): Promise<void> {
  const clientList = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  for (const client of clientList) {
    client.postMessage(message);
  }
}

async function getWindowClients(): Promise<readonly WindowClient[]> {
  return self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
}

/** Hands the target to the app's foremost window and focuses it; with none running, opens the app on the target's fragment. */
async function openByMessage(
  detail: Record<string, unknown>,
  url: string,
): Promise<void> {
  const clientList = await getWindowClients();
  const client =
    clientList.find((candidate) => candidate.focused) ??
    clientList.find((candidate) => candidate.visibilityState === "visible") ??
    clientList[0];
  if (client === undefined) {
    await self.clients.openWindow(url);
    return;
  }
  client.postMessage({ detail, type: "notification-open" });
  await client.focus();
}

function setAppBadge(): void {
  if ("setAppBadge" in navigator) {
    navigator.setAppBadge().catch(() => {
      // ignore badge failures
    });
  }
}

function hasVisibleWindowClient(clientList: readonly WindowClient[]): boolean {
  return clientList.some(
    (client) => client.focused || client.visibilityState === "visible",
  );
}

/** Whether the identity the device mirrored is the push's recipient; false with none mirrored. */
async function isForOwnIdentity(data: PushNotificationData): Promise<boolean> {
  const nsec = await getStoredPushNsec().catch(() => null);
  const pubkey = nsec ? identityFromNsec(nsec)?.pubkey : undefined;
  return (
    pubkey !== undefined && pubkey === normalizePubkeyHex(data.recipientPubkey)
  );
}

/** What a push held as far as the worker read it, never its content; undefined `message` when it was not read. */
function pushKind(
  data: PushNotificationData,
  message?: DecryptedPushMessage | null,
): string {
  if (data.type === RECURRING_REMINDER_TYPE) return "recurringReminder";
  if (message === undefined) return "inbox";
  if (message === null) return "undecrypted";
  if (message.isCashu) return "cashu";
  if (message.isPaymentNotice) return "paymentNotice";
  return message.senderPub === null ? "onchainTransfer" : "message";
}

async function reportPushOutcome(
  data: PushNotificationData,
  outcome: "shown" | "suppressed" | "dropped",
  message?: DecryptedPushMessage | null,
): Promise<void> {
  if (!serviceWorkerConfig().reportPushOutcomes) return;
  await postClientMessage({
    type: PUSH_OUTCOME_MESSAGE_TYPE,
    outcome,
    kind: pushKind(data, message),
    ...(data.outerEventId === undefined ? {} : { wrap: data.outerEventId }),
  });
}

function logSw(message: string, details?: unknown): void {
  appendPushDebugLog("sw", message, details);
}

function readPushEnvelope(value: unknown): PushNotificationEnvelope | null {
  if (!isRecord(value)) return null;

  const data = readPushNotificationData(value.data);

  return {
    ...(typeof value.body === "string" && value.body.trim().length > 0
      ? { body: value.body }
      : {}),
    ...(Object.keys(data).length > 0 ? { data } : {}),
    ...(typeof value.title === "string" && value.title.trim().length > 0
      ? { title: value.title }
      : {}),
  };
}

function truncateNotificationBody(value: string): string {
  const normalized = value.trim();
  if (normalized.length <= 140) {
    return normalized;
  }
  return `${normalized.slice(0, 140)}…`;
}

// The URL carries untrusted chat-derived text: it controls only the body.
function createSpaydResponse(url: URL): Response {
  const payload = url.searchParams.get("data") || "";

  return new Response(payload, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": 'inline; filename="platba.spayd"',
      "Content-Type": "application/x-shortpaymentdescriptor; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; sandbox allow-downloads",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function fetchWrapInboxEvent(
  envelope: PushNotificationEnvelope,
  secretKey: NostrSecretKey,
): Promise<WrapInboxEvent | null> {
  const outerEventId = (envelope.data?.outerEventId ?? "").trim();
  if (!isWrapId(outerEventId)) {
    logSw("sw decrypt fetch skipped because push envelope is incomplete", {
      data: envelope.data ?? {},
    });
    return null;
  }

  const readRelays = serviceWorkerConfig().readRelays();
  if (readRelays.length === 0) {
    logSw("sw decrypt fetch skipped because no relays were available", {
      data: envelope.data ?? {},
    });
    return null;
  }

  logSw("sw decrypt fetching outer wrap", {
    data: envelope.data ?? {},
    relayCount: readRelays.length,
    relays: readRelays,
  });

  try {
    const event = await runLinkstr(
      {
        secretKey,
        readRelays,
        allowInsecureLocalhost:
          serviceWorkerConfig().allowInsecureLocalhostRelays,
      },
      Effect.flatMap(WrapInbox, (inbox) =>
        inbox.fetchWrapEvent(outerEventId, {
          timeout: WRAP_FETCH_TIMEOUT_MS,
        }),
      ),
    );
    logSw("sw decrypt outer wrap fetch completed", {
      data: envelope.data ?? {},
      found: event !== null,
      routedTag: event?._tag ?? null,
    });
    return event;
  } catch (error) {
    logSw("sw decrypt outer wrap fetch failed", {
      data: envelope.data ?? {},
      error: getUnknownErrorMessage(error, ""),
    });
    return null;
  }
}

function buildChatPushMessage(
  event: ChatMessageReceived,
): DecryptedPushMessage | null {
  const { body } = event;
  if (
    body._tag === "TokenBody" ||
    (body._tag === "TextBody" && extractCashuTokenFromText(body.text) !== null)
  ) {
    return {
      body: getReceivedMoneyCopyForLanguage(self.navigator.language),
      isCashu: true,
      isPaymentNotice: false,
      senderPub: event.from,
    };
  }
  if (body._tag === "ImageBody") {
    return {
      body: getChatAttachmentCopyForLanguage(
        self.navigator.language,
        body.image.fileType === "application/pdf" ? "pdf" : "image",
      ),
      isCashu: false,
      isPaymentNotice: false,
      senderPub: event.from,
    };
  }
  if (body._tag !== "TextBody") return null;
  return {
    body: truncateNotificationBody(
      getChatTextNotificationCopyForLanguage(
        self.navigator.language,
        body.text,
      ),
    ),
    isCashu: false,
    isPaymentNotice: false,
    senderPub: event.from,
  };
}

function buildOnchainTransferPushMessage(
  event: AppMessageReceived,
): DecryptedPushMessage | null {
  const update = operatorTransferUpdate(
    event,
    serviceWorkerConfig().onchainOperator?.pubkey ?? null,
  );
  if (update === null) return null;
  return {
    body: getOnchainTransferUpdateCopyForLanguage(
      self.navigator.language,
      update,
    ),
    isCashu: false,
    isPaymentNotice: false,
    senderPub: null,
  };
}

function buildDecryptedPushMessage(
  event: WrapInboxEvent,
): DecryptedPushMessage | null {
  switch (event._tag) {
    case "PaymentNoticeReceived":
      return {
        body:
          event.context === "bank_payment_offer"
            ? getBankPaymentReimbursementCopyForLanguage(
                self.navigator.language,
              )
            : getReceivedMoneyCopyForLanguage(self.navigator.language),
        isCashu: false,
        isPaymentNotice: true,
        senderPub: event.from,
      };
    case "BankOfferSnapshotReceived":
      return {
        body:
          event.text ??
          bankPaymentOfferMessageText(event.amountText, event.status),
        isCashu: false,
        isPaymentNotice: false,
        senderPub: event.from,
      };
    case "ChatMessageReceived":
      return buildChatPushMessage(event);
    case "AppMessageReceived":
      return buildOnchainTransferPushMessage(event);
    // Own-copy confirmations, reactions and dropped wraps fall back to the
    // caller's generic notification, like every undecryptable push.
    default:
      return null;
  }
}

async function decryptIncomingMessageBody(
  envelope: PushNotificationEnvelope,
): Promise<DecryptedPushMessage | null> {
  logSw("sw decrypt started", {
    data: envelope.data ?? {},
  });

  const nsec = await getStoredPushNsec();
  if (!nsec) {
    logSw("sw decrypt failed because nsec is missing from indexeddb", {
      data: envelope.data ?? {},
    });
    return null;
  }

  const identity = identityFromNsec(nsec);
  if (!identity) {
    logSw("sw decrypt failed because stored nsec is invalid", {
      data: envelope.data ?? {},
    });
    return null;
  }

  const { pubkey: myPubHex, secretKey } = identity;
  const recipientPubkey = normalizePubkeyHex(envelope.data?.recipientPubkey);
  if (!recipientPubkey || recipientPubkey !== myPubHex) {
    logSw("sw decrypt failed because recipient pubkey did not match", {
      data: envelope.data ?? {},
      derivedPubkey: myPubHex,
      hasRecipientPubkey: Boolean(recipientPubkey),
    });
    return null;
  }

  const event = await fetchWrapInboxEvent(envelope, secretKey);
  if (event === null) {
    logSw("sw decrypt failed because outer wrap event was not fetched", {
      data: envelope.data ?? {},
    });
    return null;
  }

  const message = buildDecryptedPushMessage(event);
  if (message === null) {
    logSw("sw decrypt produced no notification copy for routed event", {
      data: envelope.data ?? {},
      routedTag: event._tag,
    });
    return null;
  }

  logSw("sw decrypt succeeded", {
    data: envelope.data ?? {},
    isCashuMessage: message.isCashu,
    isPaymentNotice: message.isPaymentNotice,
    senderPub: message.senderPub,
  });
  return message;
}

// Capacitor's Android origin: the shell picks the bundle folder, and a precache
// would keep serving a bundle the shell has already rolled back.
const servesNativeShell = self.location.origin === "https://localhost";

/** The routes, registered once the entry hands over the precache list its build injected. */
function registerRoutes(precacheManifest: Array<PrecacheEntry | string>): void {
  if (!servesNativeShell) precacheAndRoute(precacheManifest);

  registerRoute(
    ({ request }: { request: Request }) => request.destination === "image",
    new CacheFirst({
      cacheName: "linky-runtime-images-v1",
      plugins: [
        // @ts-expect-error workbox-expiration declares lifecycle callbacks as required `T | undefined`, incompatible with exactOptionalPropertyTypes
        new ExpirationPlugin({
          maxAgeSeconds: 7 * 24 * 60 * 60,
          maxEntries: 200,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  );

  registerRoute(
    ({ url }) =>
      url.origin === self.location.origin && url.pathname === "/platba.spayd",
    async ({ url }) => createSpaydResponse(url),
  );

  if (!servesNativeShell) {
    registerRoute(
      new NavigationRoute(createHandlerBoundToURL("index.html"), {
        // Dev inspector page and collector endpoints must reach the dev server.
        denylist: [/^\/inspector\.html/, /^\/__inspector\//],
      }),
    );
  }
}

// Debug entries are written in batches; lifecycle handlers hold the worker
// open until the batch lands so a stopped worker does not lose them.
self.addEventListener("install", (event) => {
  logSw("service worker install", { build: SW_BUILD_TAG });
  event.waitUntil(flushPushDebugLog());
});

// platform/serviceWorker.ts posts SKIP_WAITING when the user accepts the
// update banner; without this the new SW would sit in the waiting state forever.
self.addEventListener("message", (event: ExtendableMessageEvent) => {
  const data: unknown = event.data;
  if (
    data &&
    typeof data === "object" &&
    "type" in data &&
    data.type === "SKIP_WAITING"
  ) {
    void self.skipWaiting();
  }
  // Lets a freshly loaded tab check whether it is the only open client
  // before silently applying a pending update (see utils/pwaUpdate.ts).
  if (
    data &&
    typeof data === "object" &&
    "type" in data &&
    data.type === "CLIENT_COUNT"
  ) {
    const port = event.ports[0];
    if (!port) return;
    event.waitUntil(
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clientList) => {
          port.postMessage({ count: clientList.length });
        }),
    );
  }
});

self.addEventListener("activate", (event) => {
  logSw("service worker activate");
  event.waitUntil(Promise.all([self.clients.claim(), flushPushDebugLog()]));
});

self.addEventListener("error", (event: ErrorEvent) => {
  logSw("service worker error", {
    filename: event.filename,
    line: event.lineno,
    message: event.message,
  });
});

self.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
  logSw("service worker unhandled rejection", {
    reason: getUnknownErrorMessage(event.reason, ""),
  });
});

self.addEventListener("push", (event) => {
  if (!event.data) {
    logSw("push event without data");
    event.waitUntil(flushPushDebugLog());
    return;
  }

  let envelope: PushNotificationEnvelope | null = null;
  try {
    envelope = readPushEnvelope(event.data.json());
  } catch (error) {
    logSw("push event JSON parse failed", {
      error: getUnknownErrorMessage(error, ""),
    });
    envelope = null;
  }
  if (!envelope) {
    logSw("push event ignored because envelope was invalid");
    event.waitUntil(flushPushDebugLog());
    return;
  }

  const data = envelope.data ?? { type: "nostr_inbox" };
  logSw("push event parsed", {
    data,
    title: envelope.title ?? "Linky",
  });

  const onlyOwnIdentity = serviceWorkerConfig().onlyOwnIdentity === true;
  if (!onlyOwnIdentity) setAppBadge();

  console.info("[linky][sw] push received", data);
  event.waitUntil(
    (async () => {
      const forOwnIdentity = !onlyOwnIdentity || (await isForOwnIdentity(data));
      const clientList = await getWindowClients();
      const isReminder = data.type === RECURRING_REMINDER_TYPE;
      // A running app cancels its reminders, so one that arrives always shows.
      const shouldSuppressNotification =
        !isReminder && hasVisibleWindowClient(clientList);
      if (shouldSuppressNotification) {
        if (onlyOwnIdentity && forOwnIdentity) setAppBadge();
        logSw("notification suppressed because app client is visible", {
          data,
          tag: data.outerEventId ?? "linky-inbox",
        });
        await Promise.all([
          postClientMessage({
            data,
            type: "push-received",
          }),
          reportPushOutcome(data, "suppressed"),
        ]);
        return;
      }
      if (!forOwnIdentity) {
        logSw("notification dropped because the push is for another identity", {
          data,
        });
        await reportPushOutcome(data, "dropped");
        return;
      }

      // A reminder carries no wrap to decrypt; its copy is the app's own.
      const reminderCopy = isReminder
        ? getRecurringReminderCopyForLanguage(
            self.navigator.language,
            data.notifyAtSec === undefined
              ? null
              : await readRecurringReminderNotes(data.notifyAtSec).catch(
                  () => null,
                ),
          )
        : null;
      const decryptedMessage = isReminder
        ? null
        : await decryptIncomingMessageBody(envelope).catch(() => null);
      const fallbackBody =
        reminderCopy?.body ??
        (typeof envelope.body === "string" && envelope.body.trim().length > 0
          ? truncateNotificationBody(envelope.body)
          : "");
      const notificationBody = decryptedMessage?.body ?? fallbackBody;
      const senderPub = decryptedMessage?.senderPub ?? null;
      const senderContactName = senderPub
        ? await getStoredPushContactName(senderPub).catch(() => null)
        : null;
      // The identity can change while the push is read; what was read under the old one is not shown.
      if (onlyOwnIdentity) {
        if (!(await isForOwnIdentity(data))) {
          logSw(
            "notification dropped because the identity changed while it was read",
            { data },
          );
          await reportPushOutcome(data, "dropped");
          return;
        }
        setAppBadge();
      }
      const notificationTitle =
        reminderCopy?.title ??
        buildPushNotificationTitle({
          contactName: senderContactName,
          senderPubkey: senderPub ?? undefined,
          recipientIdentifier:
            envelope.data?.recipientNpub ?? envelope.data?.recipientPubkey,
          title: envelope.title,
        });
      const options: NotificationOptions = {
        badge: "/pwa-192x192.png",
        body: notificationBody,
        data: {
          ...data,
          ...(senderPub ? { senderPubkey: senderPub } : {}),
        },
        icon: "/pwa-192x192.png",
        requireInteraction: false,
        tag: isReminder
          ? "linky-recurring-reminder"
          : (data.outerEventId ?? "linky-inbox"),
      };

      logSw("push received", {
        data,
        hasDecryptedBody: Boolean(decryptedMessage),
        hasSenderContactName: Boolean(senderContactName),
        hasWindowClient: clientList.length > 0,
        isCashuMessage: decryptedMessage?.isCashu ?? false,
        isPaymentNotice: decryptedMessage?.isPaymentNotice ?? false,
        shouldSuppressNotification,
        usedFallbackBody: decryptedMessage === null && fallbackBody.length > 0,
        tag: options.tag ?? null,
        title: notificationTitle,
      });
      await Promise.all([
        postClientMessage({
          data,
          type: "push-received",
        }),
        self.registration
          .showNotification(notificationTitle, options)
          .then(() => reportPushOutcome(data, "shown", decryptedMessage))
          .then(() =>
            logSw("notification displayed", {
              data,
              isCashuMessage: decryptedMessage?.isCashu ?? false,
              isPaymentNotice: decryptedMessage?.isPaymentNotice ?? false,
              tag: options.tag ?? null,
              usedFallbackBody:
                decryptedMessage === null && fallbackBody.length > 0,
            }),
          )
          .catch((error) =>
            logSw("notification display failed", {
              data,
              error: getUnknownErrorMessage(error, ""),
            }),
          ),
      ]);
    })().finally(flushPushDebugLog),
  );
});

self.addEventListener("notificationclose", (event) => {
  logSw("notification close", {
    data: event.notification.data ?? null,
    tag: event.notification.tag,
  });
  event.waitUntil(flushPushDebugLog());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  if ("clearAppBadge" in navigator) {
    navigator.clearAppBadge().catch(() => {
      // ignore badge failures
    });
  }

  console.info("[linky][sw] notification click");
  const notificationData = readPushNotificationData(event.notification.data);
  const notificationOpenDetail = buildNotificationOpenDetail(notificationData);
  const notificationOpenUrl = buildNotificationOpenUrl(notificationData);

  logSw("notification click", {
    data: event.notification.data ?? null,
    tag: event.notification.tag,
  });
  if (serviceWorkerConfig().openInRunningAppByMessage) {
    event.waitUntil(
      Promise.all([
        flushPushDebugLog(),
        openByMessage(notificationOpenDetail, notificationOpenUrl),
      ]),
    );
    return;
  }
  event.waitUntil(
    Promise.all([
      flushPushDebugLog(),
      postClientMessage({
        detail: notificationOpenDetail,
        type: "notification-open",
      }),
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            if (client.url && "focus" in client) {
              return client
                .navigate(notificationOpenUrl)
                .then(() => client.focus());
            }
          }
          if (self.clients.openWindow) {
            return self.clients.openWindow(notificationOpenUrl);
          }
        }),
    ]),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  logSw("push subscription change", {
    hadNewSubscription: event.newSubscription !== null,
    hadOldSubscription: event.oldSubscription !== null,
  });
  event.waitUntil(
    Promise.all([
      flushPushDebugLog(),
      postClientMessage({
        hadNewSubscription: event.newSubscription !== null,
        hadOldSubscription: event.oldSubscription !== null,
        type: "push-subscription-change",
      }),
    ]),
  );
});

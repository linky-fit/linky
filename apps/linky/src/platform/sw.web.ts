/// <reference lib="es2020" />
/// <reference lib="dom" />
/// <reference lib="webworker" />

import { buildPushNotificationTitle } from "@linky-fit/linky-core/lib/pushNotificationTitle";
import { getRecurringReminderCopyForLanguage } from "@linky-fit/linky-core/lib/cashuNotificationCopy";
import { normalizePubkeyHex } from "@linky-fit/linky-core/lib/contactIdentity";
import type { OnchainOperator } from "@linky-fit/linky-core/lib/onchainOperator";
import {
  pushedWrapCopy,
  truncateNotificationBody,
  type PushedWrapCopy,
} from "@linky-fit/linky-core/lib/pushedWrapCopy";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import {
  identityFromNsec,
  runLinkstr,
  WrapId,
  WrapInbox,
  type RelayUrl,
} from "@linky-fit/linkstr";
import { Effect, Option, Schema } from "effect";
import { ExpirationPlugin } from "workbox-expiration";
import {
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";
import { getStoredPushContactName } from "./pushContactNamesStorage.web";
import { getStoredPushNsec } from "./pushNsecStorage.web";
import { readRecurringReminderNotes } from "./recurringReminderNotes.web";

declare const self: ServiceWorkerGlobalScope;

const RECURRING = "recurring_reminder";
const isWrapId = Schema.is(WrapId);

export interface ServiceWorkerConfig {
  readonly precacheManifest: Array<PrecacheEntry | string>;
  readonly readRelays: () => RelayUrl[];
  readonly allowInsecureLocalhostRelays: boolean;
  readonly onchainOperator: OnchainOperator | null;
  readonly openInRunningAppByMessage?: boolean;
  readonly onlyOwnIdentity?: boolean;
  readonly reportPushOutcomes?: boolean;
}

const PushDataSchema = Schema.Struct({
  createdAt: Schema.optional(Schema.Finite),
  notifyAtSec: Schema.optional(Schema.Finite),
  outerEventId: Schema.optional(NonBlankString),
  recipientNpub: Schema.optional(NonBlankString),
  recipientPubkey: Schema.optional(NonBlankString),
  senderPubkey: Schema.optional(NonBlankString),
  type: Schema.optional(NonBlankString),
});
type PushData = Schema.Schema.Type<typeof PushDataSchema>;
const EnvelopeSchema = Schema.Struct({
  body: Schema.optional(NonBlankString),
  data: Schema.optional(PushDataSchema),
  title: Schema.optional(NonBlankString),
});
const decodeData = (v: unknown): PushData =>
  Option.getOrElse(Schema.decodeUnknownOption(PushDataSchema)(v), () => ({}));

let config: ServiceWorkerConfig | null = null;
const cfg = () => {
  if (!config) throw new Error("Service worker not configured");
  return config;
};
const clients = () =>
  self.clients.matchAll({ type: "window", includeUncontrolled: true });
const postAll = async (msg: Record<string, unknown>) => {
  for (const c of await clients()) c.postMessage(msg);
};
const badge = (clear = false) => {
  const fn = clear ? navigator.clearAppBadge : navigator.setAppBadge;
  if (typeof fn === "function") void fn.call(navigator).catch(() => {});
};
const ownId = async (data: PushData) => {
  const nsec = await getStoredPushNsec().catch(() => null);
  const id = nsec ? identityFromNsec(nsec) : null;
  const pub = normalizePubkeyHex(data.recipientPubkey);
  return id && pub && id.pubkey === pub ? id : null;
};

const outcomeMsg = (
  data: PushData,
  outcome: "shown" | "suppressed" | "dropped",
  m?: PushedWrapCopy | null,
) =>
  postAll({
    type: "push-outcome",
    outcome,
    kind:
      data.type === RECURRING
        ? "recurringReminder"
        : m === undefined
          ? "inbox"
          : !m
            ? "undecrypted"
            : m.isCashu
              ? "cashu"
              : m.isPaymentNotice
                ? "paymentNotice"
                : m.senderPubkey === null
                  ? "onchainTransfer"
                  : "message",
    ...(data.outerEventId ? { wrap: data.outerEventId } : {}),
  });

export const configureServiceWorker = (c: ServiceWorkerConfig): void => {
  config = c;
  precacheAndRoute(c.precacheManifest);
  registerRoute(
    ({ request }: { request: Request }) => request.destination === "image",
    new CacheFirst({
      cacheName: "linky-runtime-images-v1",
      plugins: [
        // @ts-expect-error workbox-expiration types conflict with exactOptionalPropertyTypes
        new ExpirationPlugin({
          maxAgeSeconds: 7 * 86_400,
          maxEntries: 200,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  );
  registerRoute(
    ({ url }) =>
      url.origin === self.location.origin && url.pathname === "/platba.spayd",
    async ({ url }) =>
      new Response(url.searchParams.get("data") || "", {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "Content-Disposition": 'inline; filename="platba.spayd"',
          "Content-Type": "application/x-shortpaymentdescriptor; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; sandbox allow-downloads",
          "X-Content-Type-Options": "nosniff",
        },
      }),
  );
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL("index.html"), {
      denylist: [/^\/inspector\.html/, /^\/__inspector\//],
    }),
  );
};

self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e: ExtendableMessageEvent) => {
  const data: unknown = e.data;
  if (!isRecord(data)) return;
  if (data.type === "SKIP_WAITING") void self.skipWaiting();
  if (data.type === "CLIENT_COUNT" && e.ports[0]) {
    const port = e.ports[0];
    e.waitUntil(clients().then((l) => port.postMessage({ count: l.length })));
  }
});

self.addEventListener("push", (e) => {
  let raw: unknown = null;
  try {
    raw = e.data?.json();
  } catch {
    return;
  }
  const env = Option.getOrNull(Schema.decodeUnknownOption(EnvelopeSchema)(raw));
  if (!env) return;
  const data: PushData = env.data ?? { type: "nostr_inbox" };
  e.waitUntil(
    (async () => {
      const [wins, id] = await Promise.all([clients(), ownId(data)]);
      const isRem = data.type === RECURRING;
      if (
        !isRem &&
        wins.some((c) => c.focused || c.visibilityState === "visible")
      ) {
        if (id) badge();
        return void (await Promise.all([
          postAll({ data, type: "push-received" }),
          outcomeMsg(data, "suppressed"),
        ]));
      }
      if (!id) return outcomeMsg(data, "dropped");

      const rem = isRem
        ? getRecurringReminderCopyForLanguage(
            self.navigator.language,
            data.notifyAtSec === undefined
              ? null
              : await readRecurringReminderNotes(data.notifyAtSec).catch(
                  () => null,
                ),
          )
        : null;
      const wrapId = (data.outerEventId ?? "").trim();
      const relays = cfg().readRelays();
      const dec =
        !isRem && isWrapId(wrapId) && relays.length > 0
          ? await runLinkstr(
              {
                secretKey: id.secretKey,
                readRelays: relays,
                allowInsecureLocalhost: cfg().allowInsecureLocalhostRelays,
              },
              Effect.flatMap(WrapInbox, (i) =>
                i.fetchWrapEvent(wrapId, { timeout: 5000 }),
              ),
            )
              .then((ev) =>
                ev
                  ? pushedWrapCopy(ev, {
                      language: self.navigator.language,
                      operatorPubkey: cfg().onchainOperator?.pubkey ?? null,
                    })
                  : null,
              )
              .catch(() => null)
          : null;
      const senderPub = dec?.senderPubkey ?? null;
      const contactName = senderPub
        ? await getStoredPushContactName(senderPub).catch(() => null)
        : null;
      if (!(await ownId(data))) return outcomeMsg(data, "dropped");
      badge();
      const title =
        rem?.title ??
        buildPushNotificationTitle({
          contactName,
          senderPubkey: senderPub ?? undefined,
          recipientIdentifier: data.recipientNpub ?? data.recipientPubkey,
          title: env.title,
        });
      const body =
        dec?.body ??
        rem?.body ??
        (env.body ? truncateNotificationBody(env.body) : "");
      await Promise.all([
        postAll({ data, type: "push-received" }),
        self.registration
          .showNotification(title, {
            badge: "/pwa-192x192.png",
            body,
            data: {
              ...data,
              ...(senderPub ? { senderPubkey: senderPub } : {}),
            },
            icon: "/pwa-192x192.png",
            requireInteraction: false,
            tag: isRem
              ? "linky-recurring-reminder"
              : (data.outerEventId ?? "linky-inbox"),
          })
          .then(() => outcomeMsg(data, "shown", dec))
          .catch(() => {}),
      ]);
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  badge(true);
  const data = decodeData(e.notification.data);
  const route = data.type === RECURRING ? "#wallet" : "#contacts";
  const detail = { route, ...data };
  const url = `/${route}?${new URLSearchParams({ notificationOpen: JSON.stringify(detail) }).toString()}`;
  e.waitUntil(
    clients().then(async (wins) => {
      const target =
        wins.find((c) => c.focused) ??
        wins.find((c) => c.visibilityState === "visible") ??
        wins[0];
      if (!target) return void (await self.clients.openWindow(url));
      target.postMessage({ detail, type: "notification-open" });
      await target.focus();
    }),
  );
});

self.addEventListener("pushsubscriptionchange", (e) =>
  e.waitUntil(
    postAll({
      type: "push-subscription-change",
      hadNewSubscription: e.newSubscription !== null,
      hadOldSubscription: e.oldSubscription !== null,
    }),
  ),
);

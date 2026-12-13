import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { Option, Schema } from "effect";
import { inboundLinks } from "../links/pendingLinks";
import { isLogoutPending } from "../platform/logoutWipe.web";
import { holdUpdatesForWalletWorkInEveryTab } from "../platform/pwaUpdate.web";
import { startServiceWorker } from "../platform/startServiceWorker.web";

const decodeWorkerMsg = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal("notification-open"),
      detail: Schema.Unknown,
    }),
    Schema.Struct({
      type: Schema.Literal("push-outcome"),
      outcome: Schema.Literals(["shown", "suppressed", "dropped"]),
      kind: Schema.String,
      wrap: Schema.optional(Schema.String),
    }),
    Schema.Struct({
      type: Schema.Literal("push-subscription-change"),
      hadNewSubscription: Schema.Boolean,
      hadOldSubscription: Schema.Boolean,
    }),
  ]),
);

if (!isLogoutPending()) {
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.addEventListener(
      "message",
      (event: MessageEvent) => {
        const msg = Option.getOrNull(decodeWorkerMsg(event.data));
        if (!msg) return;
        if (msg.type === "notification-open")
          return void inboundLinks.offer({
            link: { _tag: "NotificationOpen", detail: msg.detail },
            source: "notification",
          });
        if (!getInspectorEmissionEnabled()) return;
        reportAppLog(
          msg.type === "push-outcome"
            ? {
                tag: "push.received",
                summary: `push (${msg.kind}) ${msg.outcome}`,
                links: msg.wrap ? { wrap: msg.wrap } : {},
                payload: { kind: msg.kind, outcome: msg.outcome },
              }
            : {
                tag: "push.subscriptionChanged",
                summary: "the browser changed the push subscription",
                payload: {
                  hadNewSubscription: msg.hadNewSubscription,
                  hadOldSubscription: msg.hadOldSubscription,
                },
              },
        );
      },
    );
  if (!__DEV__) startServiceWorker({ dev: false });
}
holdUpdatesForWalletWorkInEveryTab();

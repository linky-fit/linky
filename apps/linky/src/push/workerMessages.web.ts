import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { Option, Schema } from "effect";
import { inboundLinks } from "../links/pendingLinks";
import { PUSH_OUTCOME_MESSAGE_TYPE } from "../platform/workerMessageTypes.web";

/** The messages the service worker posts to the app's pages that the app acts on here. */
const WorkerMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("notification-open"),
    detail: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal(PUSH_OUTCOME_MESSAGE_TYPE),
    outcome: Schema.Literals(["shown", "suppressed", "dropped"]),
    kind: Schema.String,
    wrap: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("push-subscription-change"),
    hadNewSubscription: Schema.Boolean,
    hadOldSubscription: Schema.Boolean,
  }),
]);
type WorkerMessage = typeof WorkerMessage.Type;
const decodeWorkerMessage = Schema.decodeUnknownOption(WorkerMessage);

const reportPush = (message: WorkerMessage): void => {
  if (!getInspectorEmissionEnabled()) return;
  if (message.type === PUSH_OUTCOME_MESSAGE_TYPE)
    reportAppLog({
      tag: "push.received",
      summary: `push (${message.kind}) ${message.outcome}`,
      links: message.wrap === undefined ? {} : { wrap: message.wrap },
      payload: { kind: message.kind, outcome: message.outcome },
    });
  if (message.type === "push-subscription-change")
    reportAppLog({
      tag: "push.subscriptionChanged",
      summary: "the browser changed the push subscription",
      payload: {
        hadNewSubscription: message.hadNewSubscription,
        hadOldSubscription: message.hadOldSubscription,
      },
    });
};

/** Hands a tapped notification's target to the link intake and reports what became of pushes; returns the unsubscribe. */
export const listenToServiceWorker = (): (() => void) => {
  if (!("serviceWorker" in navigator)) return () => {};
  const onMessage = (event: MessageEvent) => {
    const message = Option.getOrNull(decodeWorkerMessage(event.data));
    if (message === null) return;
    if (message.type === "notification-open")
      inboundLinks.offer({
        link: { _tag: "NotificationOpen", detail: message.detail },
        source: "notification",
      });
    else reportPush(message);
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () =>
    navigator.serviceWorker.removeEventListener("message", onMessage);
};

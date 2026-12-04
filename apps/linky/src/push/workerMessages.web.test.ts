// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from "vitest";
import { inboundLinks } from "../links/pendingLinks";
import { listenToServiceWorker } from "./workerMessages.web";

const worker = new EventTarget();
let stop = () => {};
beforeEach(() => {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: worker,
  });
  stop = listenToServiceWorker();
});
afterEach(() => {
  stop();
  inboundLinks.reset();
});

const post = (data: unknown) =>
  worker.dispatchEvent(new MessageEvent("message", { data }));

it("hands a tapped notification's target to the link intake, which holds it for the session", () => {
  const detail = { route: "#contacts", outerEventId: "a".repeat(64) };
  post({ type: "notification-open", detail });
  expect(inboundLinks.take(() => true)?.link).toEqual({
    _tag: "NotificationOpen",
    detail,
  });
});

it("ignores what is not a worker message it knows", () => {
  post({ type: "push-received", data: {} });
  post("notification-open");
  expect(inboundLinks.take(() => true)).toBeNull();
});

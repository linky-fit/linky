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

it("ignores what is not a worker message it knows", () => {
  post({ type: "push-received", data: {} });
  post("notification-open");
  expect(inboundLinks.take(() => true)).toBeNull();
});

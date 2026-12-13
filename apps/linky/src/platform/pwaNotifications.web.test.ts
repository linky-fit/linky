// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { showPwaNotification } from "./pwaNotifications.web";

const notify = () =>
  showPwaNotification({
    appTitle: " Linky ",
    title: " ",
    body: " hello ",
    tag: "message",
  });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("lets the desktop shell decide visibility even when Chromium reports a focused, visible page", async () => {
  const send = vi.fn();
  vi.stubGlobal("linkyDesktop", {
    notify: send,
    handlesNotificationVisibility: true,
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("Notification", { permission: "denied" });

  await notify();

  expect(send).toHaveBeenCalledWith("Linky", "hello");
});

it("uses focus on released shells that show every notification they receive", async () => {
  const send = vi.fn();
  vi.stubGlobal("linkyDesktop", { notify: send });
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await notify();
  expect(send).not.toHaveBeenCalled();
  focus.mockReturnValue(false);
  await notify();
  expect(send).toHaveBeenCalledWith("Linky", "hello");
});

it("requests browser permission only when hidden and keeps the service worker tag", async () => {
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const requestPermission = vi.fn(async () => "granted");
  const showNotification = vi.fn();
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  vi.stubGlobal("navigator", {
    serviceWorker: { ready: Promise.resolve({ showNotification }) },
  });

  await notify();
  expect(requestPermission).not.toHaveBeenCalled();
  visibility.mockReturnValue("hidden");
  await notify();
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(showNotification).toHaveBeenCalledWith("Linky", {
    body: "hello",
    tag: "message",
  });
});

import { afterEach, expect, it, vi } from "vitest";
import {
  openAppOrWeb,
  profileLinks,
  readMobilePlatform,
} from "./sharedProfile";

const npub = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const web = `https://app.linky.fit/#add/${npub}`;

it("opens the native app on phones and the web app elsewhere", () => {
  expect(profileLinks(npub, "ios")).toEqual({
    app: `linky://add/${npub}`,
    web,
  });
  expect(profileLinks(npub, "android")).toEqual({
    app: `intent://add/${npub}#Intent;scheme=linky;package=fit.linky.app;S.browser_fallback_url=https%3A%2F%2Fapp.linky.fit%2F%23add%2F${npub};end`,
    web,
  });
  expect(profileLinks(npub, null)).toEqual({ app: null, web });
});

it.each([
  ["Mozilla/5.0 (Linux; Android 16; Pixel 9)", 5, "android"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", 5, "ios"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, "ios"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, null],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, null],
])(
  "reads the platform of %s with %i touch points",
  (userAgent, n, platform) => {
    expect(readMobilePlatform({ userAgent, maxTouchPoints: n })).toBe(platform);
  },
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ["falls back to the web app when no app opened", false, ["app", "web"]],
  ["stays put once the app took over", true, ["app"]],
])("%s", (_, appOpens, expected) => {
  vi.useFakeTimers();
  const assign = vi.fn<(url: string) => void>();
  const document = new EventTarget();
  vi.stubGlobal("window", { location: { assign } });
  vi.stubGlobal("document", document);
  openAppOrWeb({ app: "app", web: "web" });
  if (appOpens) document.dispatchEvent(new Event("visibilitychange"));
  vi.runAllTimers();
  expect(assign.mock.calls.flat()).toEqual(expected);
});

import type {
  PaymentTelemetryAppRuntime,
  PaymentTelemetryDevicePlatform,
} from "@linky-fit/linkstr";
import {
  INSTALL_PWA_DISMISS_COOLDOWN_MS,
  INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
  INSTALL_PWA_FIRST_SHOW_DELAY_MS,
} from "@linky-fit/linky-core/utils/constants";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { browserTelemetryFacts } from "./device.web";
import {
  useInstallPwaBanner,
  type InstallPwaDevice,
} from "./useInstallPwaBanner.web";

const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const deviceOf = (
  devicePlatform: PaymentTelemetryDevicePlatform,
  {
    appRuntime = "web",
    native = false,
  }: {
    readonly appRuntime?: PaymentTelemetryAppRuntime;
    readonly native?: boolean;
  } = {},
): InstallPwaDevice => {
  const facts = { ...browserTelemetryFacts(), devicePlatform, appRuntime };
  return { native, facts: () => facts };
};

type Banner = ReturnType<typeof useInstallPwaBanner>;
let banner: Banner | null = null;
const keep = (state: Banner) => {
  banner = state;
};

function Probe({ device }: { readonly device: InstallPwaDevice }) {
  const state = useInstallPwaBanner(device);
  useEffect(() => keep(state));
  return null;
}

const show = async (device: InstallPwaDevice) => {
  await render(<Probe device={device} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(INSTALL_PWA_FIRST_SHOW_DELAY_MS);
  });
  return banner;
};

const installPrompt = (outcome: "accepted" | "dismissed") =>
  Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  });

describe("useInstallPwaBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    banner = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    window.dispatchEvent(new Event("appinstalled"));
  });

  it("shows on a mobile browser a while after the start, with the steps to add it by hand", async () => {
    await render(<Probe device={deviceOf("android")} />);
    expect(banner?.visible).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    });
    expect(banner).toMatchObject({
      visible: true,
      canPromptNative: false,
      intro: "installPwaIntroAndroidManual",
      steps: [
        { text: "installPwaStepAndroidMenu" },
        { text: "installPwaStepAndroidAdd" },
      ],
    });
  });

  it("names Safari's share sheet on an iPhone", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IOS_SAFARI);
    expect(await show(deviceOf("iphone"))).toMatchObject({
      visible: true,
      intro: "installPwaIntroIos",
      steps: [
        { text: "installPwaStepIosShare" },
        { text: "installPwaStepIosAdd" },
      ],
    });
    vi.restoreAllMocks();
  });

  it.each([
    ["a desktop browser", deviceOf("mac")],
    ["the installed app", deviceOf("android", { appRuntime: "pwa" })],
    ["a native shell", deviceOf("android", { native: true })],
  ])("stays hidden in %s", async (_, device) => {
    expect((await show(device))?.visible).toBe(false);
  });

  it("stays dismissed for the cooldown and comes back after it", async () => {
    const dismissed = await show(deviceOf("android"));
    act(() => dismissed?.dismiss());
    expect(banner?.visible).toBe(false);
    expect(
      Number(localStorage.getItem(INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY)),
    ).toBe(Date.now());

    expect((await show(deviceOf("android")))?.visible).toBe(false);
    vi.setSystemTime(Date.now() + INSTALL_PWA_DISMISS_COOLDOWN_MS);
    expect((await show(deviceOf("android")))?.visible).toBe(true);
  });

  it("offers the browser's install prompt and hides once the user installs", async () => {
    await render(<Probe device={deviceOf("android")} />);
    const prompt = installPrompt("accepted");
    await act(async () => {
      window.dispatchEvent(prompt);
      await vi.advanceTimersByTimeAsync(INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    });
    expect(prompt.defaultPrevented).toBe(true);
    expect(banner).toMatchObject({
      visible: true,
      canPromptNative: true,
      intro: "installPwaIntroAndroidPrompt",
    });

    await act(async () => banner?.install());
    expect(prompt.prompt).toHaveBeenCalledOnce();
    expect(banner?.visible).toBe(false);
    expect(localStorage.getItem(INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY)).toBe(
      null,
    );
  });

  it("counts a declined install prompt as a dismissal", async () => {
    await render(<Probe device={deviceOf("android")} />);
    await act(async () => {
      window.dispatchEvent(installPrompt("dismissed"));
      await vi.advanceTimersByTimeAsync(INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    });
    await act(async () => banner?.install());
    expect(banner?.visible).toBe(false);
    expect(
      localStorage.getItem(INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY),
    ).not.toBeNull();
  });
});

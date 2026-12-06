import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { RECURRING_REMINDER_GRACE_SEC } from "@linky-fit/recurring-payment";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  DUE,
  HOUR,
  recurringOrderFixture,
} from "@linky-fit/linky-core/testing/recurringOrders";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const NSEC = encodeNsec(makeIdentity().secretKey);

/** The phone as PushSync sees it: network, permission, the OS's token listener and the push calls. */
const phone = vi.hoisted(() => ({
  ready: { ready: true, readyCount: 1 },
  disabled: false,
  permission: true,
  tokenListeners: new Set<(token: { data: string }) => void>(),
  items: new Map<string, string>(),
  ops: {
    register: vi.fn(async () => ({ success: true })),
    request: vi.fn(async () => true),
    has: vi.fn(async () => true),
    syncReminders: vi.fn(async () => ({ success: true })),
  },
}));

vi.mock("../shell/useNetworkReady", () => ({
  useNetworkReady: () => phone.ready,
}));
vi.mock("../wallet/useLinkshuCommands", () => ({
  useLinkshuCommands: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders", () => ({
  useRecurringPaymentOrders: () => [recurringOrderFixture()],
}));
vi.mock("../platform/deviceStorage.native", () => ({
  deviceKv: {
    getItem: (key: string) => phone.items.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.items.set(key, value),
  },
}));
vi.mock("expo-notifications", () => ({
  addPushTokenListener: (listener: (token: { data: string }) => void) => {
    phone.tokenListeners.add(listener);
    return { remove: () => phone.tokenListeners.delete(listener) };
  },
}));
vi.mock("./nativePush.native", () => {
  const ops = {
    arePushNotificationsDisabledByUser: () => phone.disabled,
    registerPushNotifications: phone.ops.register,
    syncRecurringReminders: phone.ops.syncReminders,
  };
  return {
    hasNotificationPermission: phone.ops.has,
    installNotificationHandler: () => {},
    mayRegisterOnItsOwn: () => !phone.disabled,
    loadNativePush: async () => ops,
    nativePushOps: ops,
    requestNotificationPermission: phone.ops.request,
  };
});

import { PushSync } from "./PushSync.native";

let rerender = () => {};
/** Lets a test render the same PushSync again, as a change of the app's state does. */
const Host = () => {
  const [, setCount] = useState(0);
  useEffect(() => {
    rerender = () => setCount((count) => count + 1);
  }, []);
  return <PushSync />;
};

/** The app comes to the foreground online once more. */
const foreground = async () => {
  phone.ready = { ready: true, readyCount: phone.ready.readyCount + 1 };
  await act(async () => rerender());
  await flush();
};

const registry = () =>
  makeTestAppRegistry({ session: signedInSession({ nsec: NSEC }) });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime((DUE - HOUR) * 1000);
  phone.ready = { ready: true, readyCount: 1 };
  phone.disabled = false;
  phone.items.clear();
  phone.tokenListeners.clear();
  phone.ops.register.mockClear();
  phone.ops.request.mockClear();
  phone.ops.has.mockClear();
  phone.ops.syncReminders.mockClear();
});

afterEach(() => vi.useRealTimers());

const flush = () => act(async () => vi.advanceTimersByTimeAsync(0));

describe("PushSync on phones", () => {
  it("asks for the permission and registers at the first start online", async () => {
    await render(<PushSync />, registry());
    await flush();

    expect(phone.ops.request).toHaveBeenCalledOnce();
    expect(phone.ops.register).toHaveBeenCalledWith(NSEC);
  });

  it("registers nothing while offline or after the user turned notifications off", async () => {
    phone.ready = { ready: false, readyCount: 0 };
    await render(<PushSync />, registry());
    phone.disabled = true;
    await render(<PushSync />, registry());
    await flush();

    expect(phone.ops.request).not.toHaveBeenCalled();
    expect(phone.ops.register).not.toHaveBeenCalled();
  });

  it("registers again on a later foreground only after the cooldown, without asking", async () => {
    await render(<Host />, registry());
    await flush();

    await foreground();
    expect(phone.ops.register).toHaveBeenCalledOnce();

    await act(async () => vi.advanceTimersByTimeAsync(5 * 60 * 1000));
    await foreground();
    expect(phone.ops.register).toHaveBeenCalledTimes(2);
    expect(phone.ops.request).toHaveBeenCalledOnce();
    expect(phone.ops.has).toHaveBeenCalledOnce();
  });

  it("registers nothing when notifications are turned off while the permission is read", async () => {
    phone.ops.request.mockImplementationOnce(async () => {
      phone.disabled = true;
      return true;
    });
    await render(<PushSync />, registry());
    await flush();

    expect(phone.ops.register).not.toHaveBeenCalled();
  });

  it("registers again only when the OS rotates the push token, not for each token it reports", async () => {
    await render(<PushSync />, registry());
    await flush();
    const report = (data: string) =>
      act(async () =>
        phone.tokenListeners.forEach((listener) => listener({ data })),
      );

    await report("device-1");
    await report("device-1");
    expect(phone.ops.register).toHaveBeenCalledOnce();

    await report("device-2");
    expect(phone.ops.register).toHaveBeenCalledTimes(2);
  });

  it("syncs the recurring reminders once the phone comes online", async () => {
    phone.ready = { ready: false, readyCount: 0 };
    await render(<Host />, registry());
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(phone.ops.syncReminders).not.toHaveBeenCalled();

    await foreground();
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(phone.ops.syncReminders).toHaveBeenCalledOnce();
  });

  it("syncs the recurring reminder times with the push service and records them on the phone", async () => {
    await render(<PushSync />, registry());
    await act(async () => vi.advanceTimersByTimeAsync(2_000));

    expect(phone.ops.syncReminders).toHaveBeenCalledWith(NSEC, [
      DUE + RECURRING_REMINDER_GRACE_SEC,
    ]);
    expect(
      [...phone.items.keys()].some((key) => key.includes("recurring")),
    ).toBe(true);
  });
});

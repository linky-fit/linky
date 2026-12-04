import { translations } from "@linky-fit/linky-core/i18n/index";
import type { ProfileStatusCurrency } from "@linky-fit/linky-core/lib/nostrStatus";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import type { ProxyPaymentPayerContact } from "@linky-fit/linky-core/types/appTypes";
import { router } from "expo-router";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render } from "../../test/render";

const t = (key: keyof typeof translations.en) => translations.en[key];

const fake: {
  payers: ProxyPaymentPayerContact[];
  selected: ProfileStatusCurrency[];
  toggle: Mock<(currency: ProfileStatusCurrency) => Promise<void>>;
} = vi.hoisted(() => ({ payers: [], selected: [], toggle: vi.fn() }));

vi.mock(
  "@linky-fit/linky-core/react/contacts/useDisplayContacts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/contacts/useDisplayContacts")
    >()),
    useProxyPaymentPayerContacts: () => fake.payers,
  }),
);
vi.mock("@linky-fit/linky-core/react/profile/useProfileStatusEditor", () => ({
  useProfileStatusEditor: () => ({
    profileStatusIsSaving: false,
    selectedProfileStatusCurrencies: fake.selected,
    toggleProfileStatusCurrency: fake.toggle,
  }),
}));

const notifications = vi.hoisted(() => ({
  enabled: true,
  isBusy: false,
  setEnabled: vi.fn<(enabled: boolean) => Promise<boolean>>(),
}));
vi.mock("../push/useNotificationsSwitch", () => ({
  useNotificationsSwitch: () => notifications,
}));

import { ProxyPaymentsScreen } from "./ProxyPaymentsScreen";

beforeEach(() => {
  fake.payers = [
    {
      contact: { id: "a", name: "Alice" },
      currencies: ["CZK"],
      pictureUrl: null,
    },
    {
      contact: { id: "b", name: "Bob" },
      currencies: ["CZK", "EUR"],
      pictureUrl: null,
    },
  ];
  fake.selected = [];
  fake.toggle.mockReset();
  notifications.enabled = true;
  notifications.setEnabled.mockReset();
  vi.mocked(router.push).mockClear();
});

describe("the proxy payments page", () => {
  it("groups the contacts who pay by currency and opens a payment typed in by hand", async () => {
    await render(<ProxyPaymentsScreen />, makeTestAppRegistry());
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-testid=proxy-payers-row]",
      ),
    ].map((row) => row.textContent);
    expect(rows).toEqual(["CZKABAlice, Bob", "EURBBob"]);
    await press(byTestId(document.body, "proxy-enter-manually"));
    expect(router.push).toHaveBeenCalledWith("/wallet/bank-payment/new");
  });

  it("advertises a currency the user pays in", async () => {
    await render(<ProxyPaymentsScreen />, makeTestAppRegistry());
    await press(
      document.querySelector<HTMLElement>(
        `[aria-label="${t("proxyPaymentsProvideEur")}"]`,
      ),
    );
    expect(fake.toggle).toHaveBeenCalledWith("EUR");
  });

  it.each([
    [true, ["EUR"]],
    [false, []],
  ])(
    "asks for notifications before advertising a currency; granted=%s",
    async (granted, toggled) => {
      notifications.enabled = false;
      notifications.setEnabled.mockResolvedValue(granted);
      await render(<ProxyPaymentsScreen />, makeTestAppRegistry());
      await press(
        document.querySelector<HTMLElement>(
          `[aria-label="${t("proxyPaymentsProvideEur")}"]`,
        ),
      );
      expect(fake.toggle).not.toHaveBeenCalled();

      await press(buttonNamed(document.body, t("enable")));
      expect(notifications.setEnabled).toHaveBeenCalledWith(true);
      expect(fake.toggle.mock.calls.flat()).toEqual(toggled);
    },
  );
});

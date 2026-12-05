import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import { contactIdFor } from "@linky-fit/linky-core/testing/recurringOrders";
import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { payAmountAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import type { DisplayCurrency } from "@linky-fit/linky-core/utils/displayAmounts";
import { router } from "expo-router";
import { act, useState } from "react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { useSyncedValue } from "./useSyncedValue";

const LINKY_ID = contactIdFor("linky");

const fake: {
  settings: Map<string, unknown>;
  writes: Array<[string, unknown]>;
  writeOutcome: WriteOutcome;
  createRecurringPayment: Mock<(input: unknown) => Promise<boolean>>;
  linkySaved: boolean;
  linkyListeners: Set<() => void>;
} = vi.hoisted(() => ({
  settings: new Map(),
  writes: [],
  writeOutcome: { ok: true },
  createRecurringPayment: vi.fn(async () => true),
  linkySaved: true,
  linkyListeners: new Set(),
}));

const saveLinky = () => {
  fake.linkySaved = true;
  fake.linkyListeners.forEach((listener) => listener());
};

vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useLoadedSetting: (key: string) =>
    fake.settings.has(key) ? fake.settings.get(key) : undefined,
}));
vi.mock("@linky-fit/linky-core/react/collaboration/usePassOnListings", () => ({
  usePassOnListings: () => ({
    setPassOnListings: async (value: boolean) => {
      fake.writes.push(["passOnListings", value]);
      return fake.writeOutcome;
    },
  }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useAllowTestMints", () => ({
  useAllowTestMints: () => ({
    setAllowTestMints: async (value: boolean) => {
      fake.writes.push(["allowTestMints", value]);
      return fake.writeOutcome;
    },
  }),
}));
const syncedCurrencies = await vi.hoisted(async () => {
  const { Atom } = await import("effect/reactivity");
  return Atom.make<DisplayCurrency[] | undefined>(undefined);
});
vi.mock(
  "@linky-fit/linky-core/state/shell/displayPrefs",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/shell/displayPrefs")
    >()),
    loadedDisplayCurrenciesAtom: syncedCurrencies,
  }),
);
vi.mock(
  "@linky-fit/linky-core/react/settings/useAllowedDisplayCurrencies",
  () => ({
    useAllowedDisplayCurrencies: () => ({
      // The device's fallback, which the synced read replaces.
      allowedDisplayCurrencies: ["sat", "usd"],
      // Held, as a write that has not landed yet.
      setAllowedDisplayCurrencies: (value: unknown) => {
        fake.writes.push(["displayCurrencies", value]);
        return new Promise(() => {});
      },
      toggleAllowedDisplayCurrency: () => {},
    }),
  }),
);
vi.mock("@linky-fit/linky-core/react/settings/useEvoluSettings", () => ({
  useEvoluStatusSummary: () => ({
    evoluConnectedServerCount: 1,
    evoluOverallStatus: "connected",
    evoluServerUrls: ["wss://evolu.example"],
  }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useDefaultMint", () => ({
  useDefaultMintDisplay: () => "mint.example",
}));
vi.mock("@linky-fit/linky-core/react/contacts/useLinkyContact", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    fake.linkyListeners.add(listener);
    return () => fake.linkyListeners.delete(listener);
  };
  return {
    useLinkyContact: () => {
      const saved = useSyncExternalStore(subscribe, () => fake.linkySaved);
      return {
        contact: { id: saved ? LINKY_ID : "", npub: FEEDBACK_CONTACT_NPUB },
        ensure: () => LINKY_ID,
        saved,
      };
    },
  };
});
vi.mock(
  "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions",
  () => ({
    useRecurringPaymentsActions: () => ({
      createRecurringPayment: fake.createRecurringPayment,
    }),
  }),
);

import { LanguageScreen, UnitsScreen } from "./PreferenceScreens";
import { SettingsHome } from "./SettingsHome";
import { SupportScreen } from "./SupportScreen";

afterEach(() => {
  fake.settings.clear();
  fake.writes.length = 0;
  fake.writeOutcome = { ok: true };
  fake.linkySaved = true;
  fake.createRecurringPayment.mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.navigate).mockClear();
});

const rowOf = (container: HTMLElement, testId: string) =>
  byTestId(container, testId);

const switchIn = (row: HTMLElement | null) =>
  row?.querySelector<HTMLElement>('[role="switch"]') ?? null;

describe("SettingsHome", () => {
  it("shows the language, appearance and unit in use and opens each setting by its path", async () => {
    const container = await render(<SettingsHome />);
    expect(rowOf(container, "open-settingsLanguage")?.textContent).toContain(
      "English",
    );
    expect(rowOf(container, "open-settingsUnits")?.textContent).toContain(
      "sat",
    );
    expect(rowOf(container, "open-mints")?.textContent).toContain(
      "mint.example",
    );
    await press(rowOf(container, "open-advanced"));
    expect(router.push).toHaveBeenCalledWith("/advanced");
    // The web's Web Push switch; phones show "Not available yet" instead.
    expect(switchIn(rowOf(container, "settings-notifications"))).not.toBeNull();
  });

  it("shows no synced switch until its setting is read, and then the stored value", async () => {
    const container = await render(<SettingsHome />);
    expect(switchIn(rowOf(container, "settings-pass-on-listings"))).toBeNull();
    expect(switchIn(rowOf(container, "settings-allow-test-mints"))).toBeNull();
    expect(fake.writes).toEqual([]);

    fake.settings.set("passOnListings", null);
    fake.settings.set("allowTestMints", false);
    const loaded = await render(<SettingsHome />);
    expect(
      switchIn(rowOf(loaded, "settings-pass-on-listings"))?.getAttribute(
        "aria-checked",
      ),
    ).toBe("true");
    expect(
      switchIn(rowOf(loaded, "settings-allow-test-mints"))?.getAttribute(
        "aria-checked",
      ),
    ).toBe("false");
  });

  it("shows no npub, as the Vite settings tab", async () => {
    const nsec = encodeNsec(NostrSecretKey.make(createSecretKey(7)));
    const container = await render(
      <SettingsHome />,
      makeTestAppRegistry({ session: signedInSession({ nsec }) }),
    );
    expect(container.textContent).not.toContain("npub1");
  });

  it("keeps a device-local switch on the device", async () => {
    const { items, ports } = memoryKvPorts();
    const container = await render(
      <SettingsHome />,
      makeTestAppRegistry({ ports }),
    );
    const before = items.get("linky.pay_with_cashu");
    await press(switchIn(rowOf(container, "settings-prefer-cashu")));
    expect(items.get("linky.pay_with_cashu")).not.toBe(before);
    expect(fake.writes).toEqual([]);
  });
});

/** A switch over a store that holds a write once it lands, as the synced settings do. */
function Toggle({
  write,
}: {
  readonly write: (value: boolean) => Promise<WriteOutcome>;
}) {
  const [stored, setStored] = useState(false);
  const [value, set] = useSyncedValue(stored, async (next: boolean) => {
    const outcome = await write(next);
    if (outcome.ok) setStored(next);
    return outcome;
  });
  return (
    <button data-testid="toggle" onClick={() => set(!value)}>
      {String(value)}
    </button>
  );
}

describe("useSyncedValue", () => {
  it("ends two quick presses where the switch shows, before the store holds either", async () => {
    const writes: Array<{ value: boolean; land: () => void }> = [];
    const write = (value: boolean) =>
      new Promise<WriteOutcome>((resolve) =>
        writes.push({ value, land: () => resolve({ ok: true }) }),
      );
    const container = await render(<Toggle write={write} />);
    const toggle = byTestId(container, "toggle");
    await press(toggle);
    await press(toggle);
    expect(toggle?.textContent).toBe("false");
    expect(writes.map(({ value }) => value)).toEqual([true, false]);
    await act(async () => writes[0]?.land());
    expect(toggle?.textContent).toBe("false");
    await act(async () => writes[1]?.land());
    expect(toggle?.textContent).toBe("false");
  });

  it("goes back to the stored value and says why when the store refuses the write", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(
      <Toggle write={async () => ({ ok: false, error: "quota" })} />,
      registry,
    );
    await press(byTestId(container, "toggle"));
    await settle();
    expect(byTestId(container, "toggle")?.textContent).toBe("false");
    expect(registry.get(toastsAtom).map((toast) => toast.message)).toEqual([
      "quota",
    ]);
  });
});

describe("LanguageScreen", () => {
  it("switches the language at once and keeps it on the device", async () => {
    const { items, ports } = memoryKvPorts();
    const registry = makeTestAppRegistry({ ports });
    const container = await render(<LanguageScreen />, registry);
    await press(byTestId(container, "language-de"));
    expect(registry.get(displayPrefsAtom).lang).toBe("de");
    expect(items.get("linky.lang")).toBe("de");
    expect(byTestId(container, "language-cs")?.textContent).toContain(
      "Čeština",
    );
  });
});

describe("UnitsScreen", () => {
  it("waits for the synced currencies, then shows and edits that list while the device's fallback is still read elsewhere", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(<UnitsScreen />, registry);
    expect(byTestId(container, "unit-usd")).toBeNull();

    fake.settings.set("displayCurrencies", ["sat", "eur"]);
    await act(async () => registry.set(syncedCurrencies, ["sat", "eur"]));
    const switchOf = (currency: string) =>
      switchIn(byTestId(container, `unit-${currency}`));
    expect(switchOf("eur")?.getAttribute("aria-checked")).toBe("true");
    expect(switchOf("usd")?.getAttribute("aria-checked")).toBe("false");
    await press(switchOf("eur"));
    expect(switchOf("eur")?.getAttribute("aria-checked")).toBe("false");
    await press(switchOf("eur"));
    expect(fake.writes).toEqual([
      ["displayCurrencies", ["sat"]],
      ["displayCurrencies", ["sat", "eur"]],
    ]);
    expect(switchOf("eur")?.getAttribute("aria-checked")).toBe("true");
  });
});

describe("SupportScreen", () => {
  const submit = (container: HTMLElement) =>
    byTestId(container, "support-submit");

  it("suggests a monthly contribution of 10 000 sat", async () => {
    const container = await render(<SupportScreen />);
    expect(
      byTestId(container, "amount-display")?.textContent?.replace(/\s/g, ""),
    ).toContain("10,000");
    expect(submit(container)?.textContent).toContain(
      "Set up a regular contribution",
    );
  });

  it("creates the recurring payment to the Linky team and remembers the support", async () => {
    const { items, ports } = memoryKvPorts();
    const container = await render(
      <SupportScreen />,
      makeTestAppRegistry({ ports }),
    );
    await press(submit(container));
    await settle();
    expect(fake.createRecurringPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: { amount: 10_000, unit: "sat" },
        contactId: LINKY_ID,
        interval: { unit: "month", count: 1 },
        note: null,
      }),
    );
    expect(items.get("linky.contacts_onboarding_has_supported")).toBe("1");
  });

  it("opens the pay screen with the amount for a one-time contribution", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(<SupportScreen />, registry);
    await press(buttonNamed(container, "Once"));
    await press(submit(container));
    expect(fake.createRecurringPayment).not.toHaveBeenCalled();
    expect(registry.get(payAmountAtom)).toBe("10000");
    expect(router.push).toHaveBeenCalledWith(
      expect.stringMatching(/^\/contact\/[^/]+\/pay$/),
    );
  });

  it("waits for a Linky contact saved just now, then opens its pay screen once", async () => {
    fake.linkySaved = false;
    const container = await render(<SupportScreen />);
    await press(buttonNamed(container, "Once"));
    await act(async () => submit(container)?.click());
    expect(router.push).not.toHaveBeenCalled();

    await act(async () => saveLinky());
    await settle();
    expect(router.push).toHaveBeenCalledOnce();
    expect(router.push).toHaveBeenCalledWith(
      expect.stringMatching(/^\/contact\/[^/]+\/pay$/),
    );
  });
});

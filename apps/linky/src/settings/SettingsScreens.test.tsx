import { FEEDBACK_CONTACT_NPUB } from "@linky-fit/linky-core/utils/constants";
import { contactIdFor } from "@linky-fit/linky-core/testing/recurringOrders";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { useState } from "react";
import { useSyncedValue } from "./useSyncedValue";

const LINKY_ID = contactIdFor("linky");

const fake: {
  createRecurringPayment: Mock<(input: unknown) => Promise<boolean>>;
} = vi.hoisted(() => ({
  createRecurringPayment: vi.fn(async () => true),
}));

vi.mock("@linky-fit/linky-core/react/contacts/useLinkyContact", () => ({
  useLinkyContact: () => ({
    contact: { id: LINKY_ID, npub: FEEDBACK_CONTACT_NPUB },
    ensure: () => LINKY_ID,
    saved: true,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions",
  () => ({
    useRecurringPaymentsActions: () => ({
      createRecurringPayment: fake.createRecurringPayment,
    }),
  }),
);

import { SupportScreen } from "./SupportScreen";

afterEach(() => {
  fake.createRecurringPayment.mockClear();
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

describe("SupportScreen", () => {
  it("creates the recurring payment to the Linky team and remembers the support", async () => {
    const { items, ports } = memoryKvPorts();
    const container = await render(
      <SupportScreen />,
      makeTestAppRegistry({ ports }),
    );
    await press(byTestId(container, "support-submit"));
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
});

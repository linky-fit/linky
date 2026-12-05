import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { createIdFromString, type ContactId } from "@linky-fit/linksync";
import {
  useContactsGuideOverlay,
  useStartContactsGuide,
} from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import { contactsGuideAtom } from "@linky-fit/linky-core/state/shell/guide";
import { topupAmountAtom } from "@linky-fit/linky-core/state/wallet/topup";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import type { ContactsGuideKey } from "@linky-fit/linky-core/types/appTypes";
import { router } from "expo-router";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestStack, testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { pathOf, type Destination } from "../navigation/routes";
import { topupInvoiceRequestAtom } from "../wallet/topupInvoiceRequest";
import { useContactsTour } from "./useContactsTour";

const alice = createIdFromString<"Contact">("alice");
const bob = createIdFromString<"Contact">("bob");

const useTourApi = () => {
  const overlay = useContactsGuideOverlay();
  return {
    guide: useAtomValue(contactsGuideAtom),
    stepId: overlay.activeStep?.step?.id ?? null,
    total: overlay.activeStep?.total ?? 0,
    back: overlay.back,
    next: overlay.next,
    start: useStartContactsGuide(),
  };
};

type TourApi = ReturnType<typeof useTourApi>;

interface Setup {
  readonly contacts?: ReadonlyArray<{ readonly id: ContactId }>;
}

/** The tour hook on a screen the test moves between, as the shell mounts it. */
const setup = ({
  contacts = [alice, bob].map((id) => ({ id })),
}: Setup = {}) => {
  const registry = makeTestAppRegistry();
  const salt = registry.get(deviceSaltAtom);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const latest: { api: TourApi | null } = { api: null };
  let done: Partial<Record<ContactsGuideKey, boolean>> = {};
  let shownContacts = contacts;
  function Shell() {
    useContactsTour({ contacts: shownContacts, doneByTask: done });
    const api = useTourApi();
    useEffect(() => {
      latest.api = api;
    });
    return null;
  }
  const render = () =>
    act(() => {
      root.render(
        <RegistryContext.Provider value={registry}>
          <Shell />
        </RegistryContext.Provider>,
      );
    });
  const tour = (): TourApi => {
    if (latest.api === null) throw new Error("not rendered");
    return latest.api;
  };
  return {
    registry,
    tour,
    /** Shows the destination, as after the user or the tour navigated there. */
    visit: (destination: Destination) => {
      testRoute.pathname = pathOf(destination, salt);
      render();
    },
    setDone: (next: Partial<Record<ContactsGuideKey, boolean>>) => {
      done = next;
      render();
    },
    setContacts: (next: ReadonlyArray<{ readonly id: ContactId }>) => {
      shownContacts = next;
      render();
    },
    start: (task: ContactsGuideKey, doneAtStart = false) =>
      act(() => tour().start(task, doneAtStart)),
    press: (action: "back" | "next") => act(() => tour()[action]()),
    pathOf: (destination: Destination) => pathOf(destination, salt),
    unmount: () => act(() => root.unmount()),
  };
};

let current: ReturnType<typeof setup> | null = null;
const begin = (options?: Setup) => {
  current = setup(options);
  current.visit({ kind: "contacts" });
  return current;
};

beforeEach(() => {
  vi.mocked(router.push).mockClear();
  vi.mocked(router.navigate).mockClear();
  vi.mocked(router.back).mockClear();
});

afterEach(() => {
  current?.unmount();
  current = null;
  testRoute.pathname = "/contacts";
});

describe("useContactsTour replay", () => {
  it("walks a task that is already done through every step", () => {
    const { setDone, start, tour, visit } = begin();
    setDone({ backup_keys: true });
    start("backup_keys", true);
    expect(tour().stepId).toBe("backup_keys_1");
    visit({ kind: "settings" });
    expect(tour().stepId).toBe("backup_keys_2");
  });

  it("still ends a task the moment the user completes it", () => {
    const { setDone, start, tour, visit } = begin();
    start("backup_keys");
    setDone({ backup_keys: true });
    visit({ kind: "settings" });
    expect(tour().guide).toBeNull();
  });
});

describe("useContactsTour moves", () => {
  it("support: follows the user from settings into the support page", () => {
    const { start, tour, visit } = begin();
    start("support");
    visit({ kind: "settings" });
    visit({ kind: "settingsSupport" });
    expect(tour().stepId).toBe("support_3");
    expect(tour().total).toBe(3);
  });

  it("linky_name: follows the user into the profile and its edit form", () => {
    const { start, tour, visit } = begin();
    start("linky_name");
    visit({ kind: "profile" });
    expect(tour().stepId).toBe("linky_name_2");
    visit({ kind: "profileEdit" });
    expect(tour().stepId).toBe("linky_name_3");
  });

  it("groups: leads to the contact a card opened and back to its conversation after the edit", () => {
    const { pathOf, start, tour, visit } = begin();
    start("groups");
    visit({ kind: "chat", id: bob });
    expect(tour().stepId).toBe("groups_2");
    visit({ kind: "contactEdit", id: bob });
    expect(tour().stepId).toBe("groups_3");
    vi.mocked(router.push).mockClear();
    visit({ kind: "contact", id: bob });
    expect(tour().stepId).toBe("groups_4");
    expect(router.push).toHaveBeenCalledWith(pathOf({ kind: "chat", id: bob }));
  });

  it("pay: goes from the conversation to the payment, and Next opens the wallet", () => {
    const { start, press, tour, visit } = begin();
    start("pay");
    visit({ kind: "chat", id: alice });
    expect(tour().stepId).toBe("pay_2");
    visit({ kind: "contactPay", id: alice });
    expect(tour().stepId).toBe("pay_3");
    press("next");
    expect(tour().stepId).toBe("pay_4");
    expect(router.navigate).toHaveBeenCalledWith("/wallet");
  });

  it("message: writing and sending is one step in the conversation", () => {
    const { start, tour, visit } = begin();
    start("message");
    visit({ kind: "chat", id: alice });
    expect(tour().stepId).toBe("message_2");
    expect(tour().total).toBe(2);
  });

  it("add_contact: shows the own code, opens contacts on Next, and ends once the form closes", () => {
    const { press, start, tour, visit } = begin();
    start("add_contact");
    visit({ kind: "profile" });
    expect(tour().stepId).toBe("add_contact_2");
    vi.mocked(router.navigate).mockClear();
    press("next");
    expect(router.navigate).toHaveBeenCalledWith("/contacts");
    visit({ kind: "contacts" });
    visit({ kind: "contactNew" });
    expect(tour().stepId).toBe("add_contact_4");
    visit({ kind: "contacts" });
    expect(tour().guide).toBeNull();
  });

  it("topup: fills a sample amount for the invoice, then shows the request", () => {
    const { press, registry, start, tour, visit } = begin();
    start("topup");
    visit({ kind: "wallet" });
    visit({ kind: "topup" });
    expect(tour().stepId).toBe("topup_3");
    press("next");
    expect(tour().stepId).toBe("topup_4");
    expect(registry.get(topupAmountAtom)).toBe("10000");
    expect(registry.get(topupInvoiceRequestAtom)).toBe(10000);
    expect(router.push).toHaveBeenCalledWith("/wallet/topup/invoice");
    press("next");
    expect(tour().stepId).toBe("topup_5");
    expect(tour().total).toBe(5);
  });

  it("proxy_payment and listings: follow the user through Collaboration", () => {
    const { start, tour, visit } = begin();
    start("proxy_payment");
    visit({ kind: "collaboration" });
    visit({ kind: "proxyPayments" });
    expect(tour().stepId).toBe("proxy_payment_3");

    visit({ kind: "contacts" });
    start("listings");
    visit({ kind: "collaboration" });
    visit({ kind: "listings" });
    visit({ kind: "listingNew" });
    expect(tour().stepId).toBe("listings_4");
  });

  it("backup_keys: never pulls the user back from settings, and Next opens settings", () => {
    const { press, start, tour, visit } = begin();
    start("backup_keys");
    vi.mocked(router.navigate).mockClear();
    press("next");
    expect(router.navigate).toHaveBeenCalledWith("/settings");
    expect(tour().stepId).toBe("backup_keys_2");

    vi.mocked(router.navigate).mockClear();
    visit({ kind: "settings" });
    visit({ kind: "settingsMasterKeys" });
    expect(tour().stepId).toBe("backup_keys_3");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("Back goes back to the screen below instead of stacking it again", () => {
    const { pathOf, press, start, tour, visit } = begin();
    start("topup");
    visit({ kind: "wallet" });
    visit({ kind: "topup" });
    visit({ kind: "topupInvoice" });
    setTestStack([
      { name: "(tabs)" },
      { name: "wallet/topup" },
      { name: "wallet/topup/invoice" },
    ]);
    vi.mocked(router.push).mockClear();
    press("back");
    expect(tour().stepId).toBe("topup_3");
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.push).not.toHaveBeenCalledWith(pathOf({ kind: "topup" }));
  });
});

describe("useContactsTour when its target is gone", () => {
  it("ends the tour once the contact it leads to is deleted", () => {
    const { setContacts, start, tour, visit } = begin();
    start("pay");
    visit({ kind: "chat", id: alice });
    expect(tour().stepId).toBe("pay_2");
    setContacts([{ id: bob }]);
    expect(tour().guide).toBeNull();
  });

  it("opens no conversation for a contact step when there is no contact", () => {
    const { press, start, tour } = begin({ contacts: [] });
    start("message");
    press("next");
    expect(tour().stepId).toBe("message_2");
    expect(router.push).not.toHaveBeenCalled();
  });
});

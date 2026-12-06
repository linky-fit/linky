import { createId } from "@linky-fit/linksync";
import {
  lnAddressPayAtom,
  lnAddressPayTargetAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { router } from "expo-router";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { useWalletNavigation } from "./walletNavigation";

describe("useWalletNavigation", () => {
  it("opens a scanned or linked lightning address with a fresh draft, not the one of the address shown before", async () => {
    const registry = makeTestAppRegistry();
    registry.set(lnAddressPayTargetAtom, "alice@linky.fit");
    registry.set(lnAddressPayAtom, {
      amount: "21",
      note: "for Alice",
      contactId: createId<"Contact">(),
    });
    const seen: ReturnType<typeof useWalletNavigation>[] = [];
    function Probe() {
      seen.push(useWalletNavigation());
      return null;
    }
    await render(<Probe />, registry);
    await act(async () =>
      seen.at(-1)?.openScanned({
        route: "lnAddressPay",
        lnAddress: "bob@linky.fit",
      }),
    );
    expect(registry.get(lnAddressPayTargetAtom)).toBe("bob@linky.fit");
    expect(registry.get(lnAddressPayAtom)).toEqual({
      amount: "",
      note: "",
      contactId: null,
    });
  });

  it("leaves an old link's recurring payment prefill in memory before it opens the form", async () => {
    const registry = makeTestAppRegistry();
    const seen: ReturnType<typeof useWalletNavigation>[] = [];
    function Probe() {
      seen.push(useWalletNavigation());
      return null;
    }
    await render(<Probe />, registry);
    const contactId = createId<"Contact">();
    let prefillAtPush: unknown = undefined;
    vi.mocked(router.push).mockImplementationOnce(() => {
      prefillAtPush = registry.get(recurringPaymentPrefillAtom);
    });
    await act(async () =>
      seen.at(-1)?.openScanned({
        route: "recurringPaymentNew",
        contactId,
        amountSat: 21,
      }),
    );
    expect(prefillAtPush).toEqual({ contactId, amountSat: 21 });
    expect(vi.mocked(router.push).mock.lastCall?.[0]).toBe(
      "/wallet/recurring/new",
    );
  });
});

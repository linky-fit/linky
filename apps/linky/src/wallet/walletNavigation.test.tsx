import { createId } from "@linky-fit/linksync";
import {
  lnAddressPayAtom,
  lnAddressPayTargetAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { describe, expect, it } from "vitest";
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
});

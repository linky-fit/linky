import { myProfileAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { TopupNoAmountScreen } from "./TopupNoAmountScreen";

// A host the URL field rejects, as a received token may name.
const TRUSTED = "https://mint";
const SUGGESTED = "https://suggested.example";

const { applyDefaultMint, setTrusted } = vi.hoisted(() => ({
  applyDefaultMint: vi.fn<(mint: string) => Promise<boolean>>(async () => true),
  setTrusted: vi.fn<(mint: string, enabled: boolean) => Promise<boolean>>(
    async () => true,
  ),
}));

vi.mock("@linky-fit/linky-core/react/wallet/useApplyDefaultMint", () => ({
  useApplyDefaultMint: () => applyDefaultMint,
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintTrust", () => ({
  useMintTrust: () => ({ trusted: [TRUSTED], setTrusted }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useAllowTestMints", () => ({
  useAllowTestMints: () => ({ allowTestMints: false }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletOps", () => ({
  useWalletOps: () => ({ walletOpRunning: false }),
}));
vi.mock("@linky-fit/linky-core/react/wallet/useMintDiscovery", () => ({
  useMintDiscovery: () => ({ ranked: [] }),
}));
vi.mock("./mints/useKnownMints", () => ({
  useMintSections: () => ({ suggestions: [SUGGESTED] }),
}));
vi.mock("./mints/MintInformation", () => ({ MintInfoDisclosure: () => null }));
vi.mock("./mints/MintParts", () => ({
  MintIdentity: ({ mint }: { mint: string }) => <span>{mint}</span>,
  MintRow: ({ mint, onPress }: { mint: string; onPress: () => void }) => (
    <button data-testid="trusted-mint" onClick={onPress}>
      {mint}
    </button>
  ),
}));

beforeEach(() => {
  applyDefaultMint.mockClear();
  setTrusted.mockClear();
});

const find = (view: HTMLElement, testID: string) =>
  view.querySelector<HTMLElement>(`[data-testid="${testID}"]`);

const press = async (view: HTMLElement, testID: string) => {
  const target = find(view, testID);
  if (target === null) throw new Error(`${testID} missing`);
  await act(async () => target.click());
};

it("shows the QR and Copy of a profile address without a default mint", async () => {
  const registry = makeTestAppRegistry();
  registry.update(myProfileAtom, (profile) => ({
    ...profile,
    lnAddress: "me@pay.example",
  }));
  const view = await render(<TopupNoAmountScreen />, registry);
  expect(find(view, "topup-address-qr")).not.toBeNull();
  expect(find(view, "topup-invoice-copy")).not.toBeNull();
  expect(find(view, "mint-url")).toBeNull();
});

it("trusts a suggested mint and makes it the default only once confirmed", async () => {
  const view = await render(<TopupNoAmountScreen />);
  await press(view, "mint-discovery-row");
  expect(setTrusted).not.toHaveBeenCalled();
  expect(view.textContent).toContain("This will be your default mint.");
  expect(find(view, "mint-add-submit")?.textContent).toBe("Trust this mint");

  await press(view, "mint-add-submit");
  expect(setTrusted.mock.calls).toEqual([[SUGGESTED, true]]);
  expect(applyDefaultMint.mock.calls).toEqual([[SUGGESTED]]);
});

it("asks to set an already trusted mint as the default", async () => {
  const view = await render(<TopupNoAmountScreen />);
  await press(view, "trusted-mint");
  expect(applyDefaultMint).not.toHaveBeenCalled();
  expect(find(view, "mint-add-submit")?.textContent).toBe("Set as default");

  await press(view, "mint-add-submit");
  expect(applyDefaultMint.mock.calls).toEqual([[TRUSTED]]);
});

it("leaves the default unset when trusting the mint fails", async () => {
  setTrusted.mockResolvedValueOnce(false);
  const view = await render(<TopupNoAmountScreen />);
  await press(view, "mint-discovery-row");
  await press(view, "mint-add-submit");
  expect(applyDefaultMint).not.toHaveBeenCalled();
});

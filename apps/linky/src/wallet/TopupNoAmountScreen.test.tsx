import { byTestId, press } from "../../test/dom";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { TopupNoAmountScreen } from "./TopupNoAmountScreen";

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
  useMintTrust: () => ({ trusted: [], setTrusted }),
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
  MintRow: () => null,
}));

it("trusts a suggested mint and makes it the default only once confirmed", async () => {
  const view = await render(<TopupNoAmountScreen />);
  await press(byTestId(view, "mint-discovery-row"));
  expect(setTrusted).not.toHaveBeenCalled();

  await press(byTestId(view, "mint-add-submit"));
  expect(setTrusted.mock.calls).toEqual([[SUGGESTED, true]]);
  expect(applyDefaultMint.mock.calls).toEqual([[SUGGESTED]]);
});

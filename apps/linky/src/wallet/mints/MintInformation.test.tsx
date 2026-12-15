import { act } from "react";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/render";
import { MintInformation } from "./MintInformation";

const copy = vi.fn();
vi.mock("../../contacts/clipboard", () => ({ useCopyText: () => copy }));
vi.mock("@linky-fit/linky-core/react/wallet/useMintInfo", () => ({
  useRefreshMintInfo: () => vi.fn(),
  useMintInfoByUrl: () => {
    const profile = {
      message: null,
      description: null,
      longDescription: null,
      version: null,
      units: [],
      nuts: [],
      contacts: [{ method: "twitter", info: "@_Example" }],
    };
    return new Map([
      ["https://mint.example", { infoJson: JSON.stringify({ profile }) }],
    ]);
  },
}));

it("labels a mint's Twitter contact as X and copies the original handle", async () => {
  const view = await render(<MintInformation mint="https://mint.example" />);
  const row = view.querySelector<HTMLElement>(
    '[aria-label="Copy · X · @_Example"]',
  );
  expect(row?.textContent).toBe("X@_Example");
  await act(() => row?.click());
  expect(copy).toHaveBeenCalledWith("@_Example");
});

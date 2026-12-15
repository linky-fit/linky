import { expect, it, vi } from "vitest";
import { render } from "../../../test/render";
import { MintDiscovery } from "./MintRatings";

vi.mock("./useKnownMints", () => ({
  useMintSections: () => ({
    suggestions: [
      "https://first.example",
      "https://issuer.example",
      "https://second.example",
    ],
  }),
}));

vi.mock("@linky-fit/linky-core/react/wallet/useMintDiscovery", () => ({
  useMintDiscovery: () => ({
    ranked: [
      "https://other.example",
      "https://issuer.example",
      "https://second.example",
    ].map((mint) => ({ mint, contacts: [] })),
  }),
}));

vi.mock("./MintParts", () => ({
  MintIdentity: ({ mint }: { mint: string }) => <span>{mint}</span>,
}));

const list = async (query = "", preview: string | null = null) =>
  render(
    <MintDiscovery
      query={query}
      preview={preview}
      exclude={["https://issuer.example"]}
      limit={1}
      onChoose={vi.fn()}
    />,
  );

it("puts presets first without duplicating ranked mints or showing the issuer", async () => {
  const view = await list();
  const rows = view.querySelectorAll('[data-testid="mint-discovery-row"]');
  expect(Array.from(rows, (row) => row.textContent)).toEqual([
    "https://first.example",
    "https://second.example",
    "https://other.example",
  ]);
  expect(view.textContent).toContain("Suggestions");
  expect(view.textContent).not.toContain("Load more");
});

it("filters suggestions and hides the section when only other results match", async () => {
  const view = await list("other");
  expect(view.textContent).not.toContain("Suggestions");
  expect(view.textContent).toContain("https://other.example");
});

it("shows a matching preset even if it has no ratings", async () => {
  const view = await list("first");
  expect(view.textContent).toContain("https://first.example");
  expect(view.textContent).not.toContain("More mints");
});

it("hides suggestions while previewing a preset", async () => {
  const view = await list("https://first.example", "https://first.example");
  expect(view.textContent).toBe("");
});

import { MintInfo, MintUrl } from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import {
  getMintFeePpk,
  getMintInfoIconUrl,
  getMintProfile,
  mintInfoRowFields,
  resolveMintIcon,
} from "./mintInfoHelpers";

const info = (overrides: Partial<MintInfo> = {}) =>
  new MintInfo({
    url: MintUrl.make("https://cashu.example"),
    name: "Cashu example",
    inputFeePpk: 100,
    supportsMpp: true,
    supportsP2pk: false,
    isFakeLightning: false,
    iconUrl: "https://cashu.example/icon.png",
    ...overrides,
  });

it("falls back to the built-in icon for an HTTP mint with an HTTP icon", () => {
  const { url } = resolveMintIcon(
    "http://localhost:20364",
    JSON.stringify({ icon_url: "/mint.png" }),
    new Set(),
  );
  expect(url).toMatch(/^data:image\//);
});

describe("mintInfoRowFields", () => {
  it("stores what the fee row, the icon and MPP read back", () => {
    const fields = mintInfoRowFields(info());

    expect(getMintFeePpk(fields.feesJson)).toBe(100);
    expect(getMintInfoIconUrl("https://cashu.example", fields.infoJson)).toBe(
      "https://cashu.example/icon.png",
    );
    expect(fields.supportsMpp).toBe("1");
  });

  it("keeps the published profile and distinguishes old cached rows that need a refresh", () => {
    const profile = {
      message: "Minting paused",
      description: null,
      longDescription: null,
      version: "Example/1",
      units: ["sat", "usd"],
      nuts: [5, 7],
      contacts: [{ method: "email", info: "support@example.com" }],
    };
    expect(
      getMintProfile(mintInfoRowFields(info({ profile })).infoJson),
    ).toEqual(profile);
    expect(getMintProfile(mintInfoRowFields(info()).infoJson)).toBeNull();
  });

  it("stores a zero fee as known and a missing one as unknown", () => {
    expect(
      getMintFeePpk(mintInfoRowFields(info({ inputFeePpk: 0 })).feesJson),
    ).toBe(0);
    expect(
      mintInfoRowFields(info({ inputFeePpk: null, supportsMpp: false })),
    ).toMatchObject({ feesJson: null, supportsMpp: null });
  });
});

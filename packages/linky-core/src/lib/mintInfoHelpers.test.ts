import { describe, expect, it } from "vitest";
import {
  getEncounteredMintUrls,
  repairStoredMintInfoRow,
} from "./mintInfoHelpers";

const bolt11Method = {
  method: "bolt11",
  unit: "sat",
  min_amount: 0,
  max_amount: 100000,
  description: true,
};

// A realistic NUT-06 /v1/info response, longer than the 1000 characters the
// stored blob used to be cut at.
const nut06Info = {
  name: "Example mint",
  pubkey: "02".padEnd(66, "ab"),
  version: "Nutshell/0.20.3",
  description: "A mint whose NUT-06 info is longer than 1000 characters",
  description_long:
    "Publishes the usual NUT-06 capability map, so the JSON text is far " +
    "longer than the 1000 characters the stored blob used to be cut at.",
  contact: [
    { method: "email", info: "ops@cashu.example" },
    { method: "twitter", info: "@cashu_example" },
    { method: "nostr", info: "npub1example" },
  ],
  motd: "",
  icon_url: "https://cashu.example/icon.png",
  urls: ["https://cashu.example"],
  time: 1_757_900_000,
  nuts: {
    "4": { methods: [bolt11Method], disabled: false },
    "5": { methods: [bolt11Method], disabled: false },
    "7": { supported: true },
    "8": { supported: true },
    "9": { supported: true },
    "10": { supported: true },
    "11": { supported: true },
    "12": { supported: true },
    "14": { supported: true },
    "15": { methods: [{ method: "bolt11", unit: "sat" }] },
    "17": {
      supported: [
        {
          method: "bolt11",
          unit: "sat",
          commands: ["bolt11_mint_quote", "bolt11_melt_quote", "proof_state"],
        },
      ],
    },
    "19": {
      ttl: 3600,
      cached_endpoints: [
        { method: "POST", path: "/v1/mint/bolt11" },
        { method: "POST", path: "/v1/swap" },
        { method: "POST", path: "/v1/melt/bolt11" },
      ],
    },
    "20": { supported: true },
  },
};

describe("repairStoredMintInfoRow", () => {
  const row = {
    feesJson: '{"ppk":100,"raw":null}',
    id: "row-1",
    infoJson: JSON.stringify(nut06Info),
    lastCheckedAtSec: 1_757_900_000,
    url: "https://cashu.example",
  };

  it("keeps rows whose stored JSON parses", () => {
    expect(repairStoredMintInfoRow(row)).toBe(row);
  });

  it("drops a blob cut at 1000 characters and clears the check time", () => {
    const truncated = { ...row, infoJson: row.infoJson.slice(0, 1000) };

    expect(repairStoredMintInfoRow(truncated)).toEqual({
      ...truncated,
      infoJson: null,
      lastCheckedAtSec: null,
    });
  });
});

describe("getEncounteredMintUrls", () => {
  it("uses available proofs and ignores held, handed-out, and spent ones", () => {
    expect(
      getEncounteredMintUrls([
        { mint: "https://parsed.example/", state: "available" },
        { mint: "https://held.example", state: "held" },
        { mint: "https://out.example", state: "handedOut" },
        { mint: "https://spent.example", state: "spent" },
      ]),
    ).toEqual(["https://parsed.example"]);
  });
});

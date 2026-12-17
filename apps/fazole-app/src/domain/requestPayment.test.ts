import { MintUrl } from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import { planRequestPayment, type HeldMint } from "./requestPayment";

const a = MintUrl.make("https://a.example");
const b = MintUrl.make("https://b.example");
const held = (mint: MintUrl, sats: number): HeldMint => ({
  mint,
  sats,
  inputFeePpk: 0,
});

const plan = (overrides: Partial<Parameters<typeof planRequestPayment>[0]>) =>
  planRequestPayment({
    amount: 100,
    acceptedMints: [`${a}/`],
    mintsAdvisory: false,
    outsideMintFee: 0,
    held: [],
    targetMint: a,
    ...overrides,
  });

describe("paying a payment request", () => {
  it("sends from a held mint the request lists, whatever its spelling", () => {
    expect(plan({ held: [held(b, 500), held(a, 150)] })).toEqual({
      kind: "direct",
      mint: a,
      methodFee: 0,
      feeSats: 0,
    });
  });

  it("adds the request's fee for paying from a mint it only prefers", () => {
    expect(
      plan({ held: [held(b, 500)], mintsAdvisory: true, outsideMintFee: 2 }),
    ).toEqual({ kind: "direct", mint: b, methodFee: 2, feeSats: 2 });
  });

  it("moves the sats over Lightning when no listed mint covers it", () => {
    expect(plan({ held: [held(a, 50), held(b, 500)] })).toEqual({
      kind: "lightning",
      targetMint: a,
      sources: [held(b, 500)],
    });
  });

  it("counts the input fees of both sides against the balance", () => {
    expect(plan({ held: [{ mint: a, sats: 101, inputFeePpk: 100 }] })).toEqual({
      kind: "insufficient",
    });
  });
});

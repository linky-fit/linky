import { Amount as CA, getEncodedToken } from "@cashu/cashu-ts";
import * as D from "../domain";
import * as C from "./codec";

const b64u = (j: string) => Buffer.from(j).toString("base64url");
const V1 = "009a1f293253e41e";
const V2 = "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104";
const HEX_C = "02" + "cd".repeat(32);
const v3 = (
  proofs: ReadonlyArray<Record<string, unknown>>,
  extra: { mint?: string; unit?: string; memo?: string } = {},
) =>
  "cashuA" +
  b64u(
    JSON.stringify({
      token: [{ mint: extra.mint ?? "https://mint.example", proofs }],
      ...extra,
    }),
  );
const v4 = (id: string) =>
  getEncodedToken({
    mint: "https://mint.example",
    unit: "sat",
    proofs: [{ id, amount: CA.from(21), secret: "test-secret", C: HEX_C }],
  });
const LP1 = {
  amount: 2,
  C: "02" + "dd".repeat(32),
  id: V2,
  secret: "fa".repeat(32),
};
const LP2 = {
  amount: 3,
  C: "03" + "a7".repeat(32),
  id: V2,
  secret: "5b".repeat(32),
};
const legacyBundle = JSON.stringify({
  id: "cashu-me-export",
  mint: "https://cashu.cz",
  unit: "sat",
  proofs: [[LP1, LP2]],
});

describe("token codec", () => {
  it("decodes v3, round-trips encodeToken, rejects invalid tokens, and extracts secrets", () => {
    const p1 = { id: V1, amount: 21, secret: "secret", C: HEX_C };
    expect(C.decodeTokenText(v3([p1]))).toEqual(
      new C.DecodedToken({
        mint: D.MintUrl.make("https://mint.example"),
        unit: D.CurrencyUnit.make("sat"),
        memo: null,
        proofs: [
          new C.Proof({
            id: D.KeysetId.make(V1),
            amount: D.Amount.make(21),
            secret: "secret",
            C: HEX_C,
          }),
        ],
      }),
    );
    for (const memo of ["hi", undefined]) {
      const dec = C.decodeTokenText(
        v3([p1], { unit: "sat", ...(memo ? { memo } : {}) }),
      );
      assert(dec !== null);
      expect(C.decodeTokenText(C.encodeToken(dec))).toEqual(dec);
    }
    const multi =
      "cashuA" +
      b64u(
        JSON.stringify({
          token: [
            {
              mint: "https://a.example",
              proofs: [{ id: V1, amount: 1, secret: "s", C: "c" }],
            },
            {
              mint: "https://b.example",
              proofs: [{ id: V1, amount: 2, secret: "s", C: "c" }],
            },
          ],
        }),
      );
    for (const bad of [
      multi,
      v3([]),
      ...[2.5, 0, -1].map((amount) =>
        v3([{ id: V1, amount, secret: "s", C: "c" }]),
      ),
      v4(V2),
    ])
      expect(C.decodeTokenText(bad)).toBeNull();
    const payload = JSON.stringify({
      id: "pay-1",
      mint: "https://mint.example",
      unit: "sat",
      proofs: [{ id: V2, amount: 21, secret: "test-secret", C: HEX_C }],
    });
    for (const raw of [
      v4(V2),
      v3([{ id: V1, amount: 21, secret: "test-secret", C: HEX_C }]),
      payload,
    ])
      expect(C.tokenProofSecrets(raw)).toEqual(new Set(["test-secret"]));
    expect(C.parseTokenText(v4(V2))).toEqual(
      new C.ParsedToken({
        amount: D.Amount.make(21),
        mint: D.MintUrl.make("https://mint.example"),
        unit: D.CurrencyUnit.make("sat"),
        memo: null,
      }),
    );
  });
  it("normalizes legacy nested bundles (preserving dleq) and extracts wrapped tokens", () => {
    const expected =
      "cashuA" +
      b64u(
        JSON.stringify({
          token: [{ mint: "https://cashu.cz", proofs: [LP1, LP2] }],
          unit: "sat",
        }),
      );
    expect(C.normalizeTokenText(legacyBundle)).toBe(expected);
    expect(C.parseTokenText(legacyBundle)?.amount).toBe(D.Amount.make(5));
    expect(C.decodeTokenText(legacyBundle)?.proofs.map((p) => p.id)).toEqual([
      D.KeysetId.make(V2),
      D.KeysetId.make(V2),
    ]);
    const withDleq = JSON.stringify({
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [{ ...LP1, dleq: { e: "aa", r: "bb", s: "cc" } }],
    });
    const norm = C.normalizeTokenText(withDleq);
    assert(norm !== null);
    expect(Buffer.from(norm.slice(6), "base64url").toString()).toContain(
      '"dleq"',
    );
    expect(C.parseTokenText(withDleq)?.amount).toBe(D.Amount.make(2));
    const tok = v3([{ amount: 21, secret: "secret", C: "c", id: "keyset" }]);
    for (const [input, want] of [
      [`cashu://${tok}`, tok],
      [`web+cashu://${tok}`, tok],
      [encodeURIComponent(`cashu://${tok}`), tok],
      [`CASHUA${tok.slice(6)}`, tok],
      [`check this ${legacyBundle} out`, expected],
      [
        JSON.stringify({ amountSat: 76, type: "linky.bank_payment_offer" }),
        null,
      ],
    ] as const)
      expect(C.extractTokenText(input)).toBe(want);
  });
});

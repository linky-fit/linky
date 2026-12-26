import * as nodeCrypto from "node:crypto";
import {
  Amount,
  createBlindSignature,
  createDLEQProof,
  hashToCurve,
  hasValidDleq,
  OutputData,
  pointFromHex,
  stripDleq,
  type HasKeysetKeys,
  type Proof,
  type SerializedBlindedSignature,
  type SerializedDLEQ,
} from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FastOutputData, withoutVerifiedDleqs } from "./fastUnblind";
import {
  decompress,
  fastHashToCurve,
  FIELD_PRIME,
  isOffCurve,
  multiply,
  scalarToHex,
  SECP256K1_ORDER,
  type NativeSecp256k1,
} from "./nativeSecp256k1";

// Node's module has the same members react-native-quick-crypto installs.
const node: NativeSecp256k1 = nodeCrypto;

const KEYSETS = [
  "009a1f293253e41e",
  "016236b07d9752d5e6c819034d2b4772e71562edacf62e15ec9cdeaeafa4841d78",
];
const AMOUNT = Amount.from(8);
const RANDOM_CASES = 8;
const G = pointFromHex(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
);

const randomScalar = (): bigint =>
  (BigInt(`0x${nodeCrypto.randomBytes(32).toString("hex")}`) %
    (SECP256K1_ORDER - 1n)) +
  1n;

const serialized = (dleq: {
  s: Uint8Array;
  e: Uint8Array;
}): SerializedDLEQ => ({ s: bytesToHex(dleq.s), e: bytesToHex(dleq.e) });

const signatureOf = (
  output: OutputData,
  mintKey: bigint,
): SerializedBlindedSignature => {
  const key = hexToBytes(scalarToHex(mintKey));
  const B_ = pointFromHex(output.blindedMessage.B_);
  const { id } = output.blindedMessage;
  return {
    id,
    amount: AMOUNT,
    C_: createBlindSignature(B_, key, id).C_.toHex(true),
    dleq: serialized(createDLEQProof(B_, key)),
  };
};

const withoutDleq = ({
  id,
  amount,
  C_,
}: SerializedBlindedSignature): SerializedBlindedSignature => ({
  id,
  amount,
  C_,
});

const keysetOf = (id: string, mintKey: bigint): HasKeysetKeys => ({
  id,
  keys: { [AMOUNT.toString()]: G.multiply(mintKey).toHex(true) },
});

const signed = (
  output = OutputData.createSingleRandomData(8, KEYSETS[1]!),
  mintKey = randomScalar(),
) => {
  return {
    output,
    keyset: keysetOf(output.blindedMessage.id, mintKey),
    signature: signatureOf(output, mintKey),
  };
};

type Signed = ReturnType<typeof signed>;

/** The proof, or the error, `toProof` ends in. */
const outcome = (toProof: () => Proof): unknown => {
  try {
    return toProof();
  } catch (error) {
    return error;
  }
};

const useNative = (native: object) => vi.stubGlobal("crypto", native);

/** Fails the test when cashu-ts's own unblinding runs. */
const nativeOnly = () =>
  vi.spyOn(OutputData.prototype, "toProof").mockImplementation(() => {
    throw new Error("fell back to cashu-ts");
  });

beforeEach(() => useNative(nodeCrypto));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const plain = (output: OutputData) =>
  new OutputData(
    output.blindedMessage,
    output.blindingFactor,
    output.secret,
    output.ephemeralE,
  );

const expectSameOutcome = ({ output, signature, keyset }: Signed): unknown => {
  const expected = outcome(() => plain(output).toProof(signature, keyset));
  const actual = outcome(() =>
    FastOutputData.from(output).toProof(signature, keyset),
  );
  expect(actual).toEqual(expected);
  return actual;
};

const outputWith = (blindingFactor: bigint, secret = "secret"): OutputData => {
  const secretBytes = utf8ToBytes(secret);
  const B_ = hashToCurve(secretBytes).add(G.multiply(blindingFactor));
  return new OutputData(
    { amount: AMOUNT, B_: B_.toHex(true), id: KEYSETS[1]! },
    blindingFactor,
    secretBytes,
  );
};

describe("FastOutputData", () => {
  // https://github.com/cashubtc/nuts/blob/main/legacy/tests/12-tests.md
  it.each([
    {
      K: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
      C_: "02a9acc1e48c25eeeb9289b5031cc57da9fe72f3fe2861d264bdc074209b107ba2",
      e: "9818e061ee51d5c8edc3342369a554998ff7b4381c8652d724cdf46429be73d9",
      s: "9818e061ee51d5c8edc3342369a554998ff7b4381c8652d724cdf46429be73da",
    },
    {
      K: "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
      C_: "0244eccfc7a348274458bb38044c7f3c389b3c2086c7ec18b5812d2877ab937787",
      e: "2a16ffee280aff3c429045607f9b8e0bf8b35910c44c1b20b9dfaf01b263d7b3",
      s: "9df27731238334718d120d4f74611a7c668233f988e687ac3fb188f0a34a2dab",
    },
  ])("accepts the NUT-12 signature vector of $K", ({ K, C_, e, s }) => {
    const output = new OutputData(
      {
        amount: AMOUNT,
        id: "00882760bfa2eb41",
        B_: "02a9acc1e48c25eeeb9289b5031cc57da9fe72f3fe2861d264bdc074209b107ba2",
      },
      randomScalar(),
      utf8ToBytes("secret"),
    );
    const signature = {
      id: "00882760bfa2eb41",
      amount: AMOUNT,
      C_,
      dleq: { e, s },
    };
    const keyset = { id: "00882760bfa2eb41", keys: { 8: K } };
    const expected = output.toProof(signature, keyset);
    nativeOnly();
    expect(FastOutputData.from(output).toProof(signature, keyset)).toEqual(
      expected,
    );
  });

  // https://github.com/cashubtc/nuts/blob/main/legacy/tests/00-tests.md
  it.each([
    {
      x: "d341ee4871f1f889041e63cf0d3823c713eea6aff01e80f1719f08f9e5be98f6",
      r: "99fce58439fc37412ab3468b73db0569322588f62fb3a49182d67e23d877824a",
      B_: "033b1a9737a40cc3fd9b6af4b723632b76a67a36782596304612a6c2bfb5197e6d",
    },
    {
      x: "f1aaf16c2239746f369572c0784d9dd3d032d952c2d992175873fb58fae31a60",
      r: "f78476ea7cc9ade20f9e05e58a804cf19533f03ea805ece5fee88c8e2874ba50",
      B_: "029bdf2d716ee366eddf599ba252786c1033f47e230248a4612a5670ab931f1763",
    },
  ])("matches cashu-ts for the binary NUT-00 message $B_", ({ x, r, B_ }) => {
    const mintKey = BigInt(`0x${"7f".repeat(32)}`);
    const output = new FastOutputData(
      { amount: AMOUNT, B_, id: KEYSETS[0]! },
      BigInt(`0x${r}`),
      hexToBytes(x),
    );
    const signature = signatureOf(output, mintKey);
    const keyset = keysetOf(KEYSETS[0]!, mintKey);
    expectSameOutcome({ output, signature, keyset });
    const product = multiply(node, output.blindingFactor, G.multiply(mintKey));
    expect(pointFromHex(signature.C_).subtract(product).toHex(true)).toBe(
      hashToCurve(hexToBytes(x)).multiply(mintKey).toHex(true),
    );
  });

  it("returns cashu-ts's proof for random signatures of every output kind", () => {
    const p2pk = {
      pubkey: G.multiply(randomScalar()).toHex(true),
      blindKeys: true,
    };
    const outputs = Array.from({ length: RANDOM_CASES }, (_, index) => {
      const id = KEYSETS[index % 2]!;
      switch (index % 4) {
        case 0:
          return OutputData.createSingleP2PKData(p2pk, 8, id);
        case 1:
          // A melt's blank output; the mint sets the amount.
          return OutputData.createSingleRandomData(0, id);
        default:
          return OutputData.createSingleDeterministicData(
            8,
            nodeCrypto.randomBytes(64),
            index,
            id,
          );
      }
    });
    const cases = outputs.flatMap((output, index) => {
      const mintKey = randomScalar();
      // Opposite keys give opposite proofs, so both signs of y always occur.
      return [mintKey, SECP256K1_ORDER - mintKey].map((key) => {
        const { signature, keyset } = signed(output, key);
        const answer = index % 5 === 0 ? withoutDleq(signature) : signature;
        return {
          fast: () => FastOutputData.from(output).toProof(answer, keyset),
          expected: output.toProof(answer, keyset),
        };
      });
    });
    nativeOnly();
    for (const { fast, expected } of cases) expect(fast()).toEqual(expected);
    const signs = new Set(cases.map(({ expected }) => expected.C.slice(0, 2)));
    expect(signs).toEqual(new Set(["02", "03"]));
  }, 60_000);

  it.each<[string, (valid: Signed, other: Signed) => Partial<Signed>]>([
    [
      "C_",
      ({ signature }, other) => ({
        signature: { ...signature, C_: other.signature.C_ },
      }),
    ],
    [
      "the sign of C_",
      ({ signature }) => ({
        signature: {
          ...signature,
          C_: pointFromHex(signature.C_).negate().toHex(true),
        },
      }),
    ],
    [
      "e",
      ({ signature }, other) => ({
        signature: {
          ...signature,
          dleq: { ...signature.dleq!, e: other.signature.dleq!.e },
        },
      }),
    ],
    [
      "s",
      ({ signature }, other) => ({
        signature: {
          ...signature,
          dleq: { ...signature.dleq!, s: other.signature.dleq!.s },
        },
      }),
    ],
    [
      "B_",
      ({ output }, other) => ({
        output: new OutputData(
          other.output.blindedMessage,
          output.blindingFactor,
          output.secret,
        ),
      }),
    ],
    ["the mint key", (_, { keyset }) => ({ keyset })],
  ])("rejects a signature with %s swapped", (_, tamper) => {
    const valid = signed();
    expect(
      expectSameOutcome({ ...valid, ...tamper(valid, signed()) }),
    ).toHaveProperty("message", "DLEQ verification failed on mint response");
  });

  it.each<[string, (dleq: SerializedDLEQ) => SerializedDLEQ]>([
    ["an s of zero", (dleq) => ({ ...dleq, s: scalarToHex(0n) })],
    [
      "an s past the order",
      (dleq) => ({ ...dleq, s: scalarToHex(SECP256K1_ORDER + 1n) }),
    ],
    ["an s without its padding", (dleq) => ({ ...dleq, s: "1" })],
    ["an s that is not hex", (dleq) => ({ ...dleq, s: "zz".repeat(32) })],
    ["an e of zero", (dleq) => ({ ...dleq, e: scalarToHex(0n) })],
    ["uppercase hex", ({ e, s }) => ({ e: e.toUpperCase(), s })],
  ])("treats %s as cashu-ts does", (_, change) => {
    const valid = signed();
    const dleq = change(valid.signature.dleq!);
    expectSameOutcome({ ...valid, signature: { ...valid.signature, dleq } });
  });

  it("leaves a signature from another keyset to cashu-ts", () => {
    const { output, keyset, signature } = signed();
    const answer = { ...signature, id: KEYSETS[0]! };
    expectSameOutcome({ output, keyset, signature: answer });
    nativeOnly();
    expect(() => FastOutputData.from(output).toProof(answer, keyset)).toThrow(
      "fell back to cashu-ts",
    );
  });

  it("fails as cashu-ts does when a signature or key is missing", () => {
    const { output, keyset, signature } = signed();
    const answers: SerializedBlindedSignature[] = JSON.parse("[null]");
    expectSameOutcome({ output, keyset, signature: answers[0]! });
    expectSameOutcome({ output, keyset: { ...keyset, keys: {} }, signature });
  });

  it.each([1n, 2n, SECP256K1_ORDER - 2n, SECP256K1_ORDER - 1n])(
    "unblinds with the edge blinding factor %s",
    (blindingFactor) => {
      expect(
        expectSameOutcome(signed(outputWith(blindingFactor))),
      ).toHaveProperty("C");
    },
  );

  it.each([
    ["the point at infinity", "00"],
    ["an x past the field", "02" + "ff".repeat(32)],
    ["an x that is not on the curve", "02" + scalarToHex(5n)],
    ["an unknown prefix", "05" + G.toHex(true).slice(2)],
    ["a short point", G.toHex(true).slice(0, -2)],
    ["an uncompressed point", G.toHex(false)],
    ["nothing", ""],
  ])("treats %s as cashu-ts does", (_, point) => {
    const { output, keyset, signature } = signed();
    const broken = { ...signature, C_: point };
    for (const answer of [broken, withoutDleq(broken)])
      expectSameOutcome({ output, keyset, signature: answer });
    const keys = { [AMOUNT.toString()]: point };
    for (const answer of [signature, withoutDleq(signature)])
      expectSameOutcome({
        output,
        keyset: { ...keyset, keys },
        signature: answer,
      });
  });

  it("fails as cashu-ts does when the unblinded point is infinity", () => {
    const output = outputWith(1n);
    const { id } = output.blindedMessage;
    const signature = { id, amount: AMOUNT, C_: G.toHex(true) };
    expect(
      expectSameOutcome({ output, keyset: keysetOf(id, 1n), signature }),
    ).toBeInstanceOf(Error);
  });

  const otherPoint = G.multiply(12345n).toHex(false);
  const withEcdh = (
    computeSecret: (secret: Uint8Array) => Uint8Array,
  ): object => ({
    ...nodeCrypto,
    createECDH: (curve: string) => {
      const ecdh = nodeCrypto.createECDH(curve);
      return {
        setPrivateKey: (key: Uint8Array) => ecdh.setPrivateKey(key),
        getPublicKey: () => ecdh.getPublicKey(),
        computeSecret: (point: string) =>
          computeSecret(ecdh.computeSecret(point, "hex")),
      };
    },
  });
  const withConvertKey = (convertKey: () => unknown): object => ({
    ...nodeCrypto,
    ECDH: { convertKey },
  });

  it.each<[string, object]>([
    ["missing", {}],
    [
      "too old to convert keys",
      { createECDH: nodeCrypto.createECDH, ECDH: undefined },
    ],
    [
      "throwing",
      withEcdh(() => {
        throw new Error("no key set");
      }),
    ],
    ["returning no bytes", withEcdh(() => new Uint8Array())],
    ["returning short secrets", withEcdh((x) => x.subarray(1))],
    [
      "returning another valid x",
      withEcdh(() => hexToBytes(otherPoint.slice(2, 66))),
    ],
    ["converting to undefined", withConvertKey(() => undefined)],
    ["converting to garbage", withConvertKey(() => "04" + "11".repeat(64))],
    ["converting to another point", withConvertKey(() => otherPoint)],
  ])("uses cashu-ts when the native module is %s", (_, native) => {
    useNative({ getRandomValues: nodeCrypto.getRandomValues, ...native });
    const valid = signed();
    expect(expectSameOutcome(valid)).toHaveProperty("C");
    expect(
      expectSameOutcome({ ...valid, signature: withoutDleq(valid.signature) }),
    ).toHaveProperty("C");
  });
});

describe("multiply", () => {
  it("returns noble's point for random scalars", () => {
    for (let index = 0; index < RANDOM_CASES; index += 1) {
      const scalar = randomScalar();
      const point = G.multiply(randomScalar());
      const product = point.multiply(scalar);
      expect(multiply(node, scalar, point).toHex(true)).toBe(
        product.toHex(true),
      );
      expect(multiply(node, SECP256K1_ORDER - scalar, point).toHex(true)).toBe(
        product.negate().toHex(true),
      );
    }
  });
});

describe("fastHashToCurve", () => {
  // https://github.com/cashubtc/nuts/blob/main/legacy/tests/00-tests.md
  it.each([
    [
      "00".repeat(32),
      "024cce997d3b518f739663b757deaec95bcd9473c30a14ac2fd04023a739d1a725",
    ],
    [
      "00".repeat(31) + "01",
      "022e7158e11c9506f1aa4248bf531298daa7febd6194f003edcd9b93ade6253acf",
    ],
    [
      "00".repeat(31) + "02",
      "026cdbe15362df59cd1dd3c9c11de8aedac2106eca69236ecd9fbe117af897be4f",
    ],
  ])("hashes the NUT-00 message %s", (message, point) => {
    expect(fastHashToCurve(node, hexToBytes(message)).toHex(true)).toBe(point);
  });

  it("returns cashu-ts's point for random secrets", () => {
    const convertKey = vi.fn(node.ECDH.convertKey);
    const native = { createECDH: node.createECDH, ECDH: { convertKey } };
    for (let index = 0; index < 1_000; index += 1) {
      const secret = nodeCrypto.randomBytes(1 + (index % 100));
      expect(fastHashToCurve(native, secret).toHex(true)).toBe(
        hashToCurve(secret).toHex(true),
      );
    }
    // No call threw, so cashu-ts never stepped in and no error was built.
    expect(convertKey).toHaveBeenCalledTimes(1_000);
    expect(convertKey).toHaveReturnedTimes(1_000);
  }, 60_000);

  it("returns cashu-ts's point when one call fails on a valid candidate", () => {
    for (let index = 0; index < 50; index += 1) {
      const secret = utf8ToBytes(`secret ${index}`);
      let failures = 0;
      const convertKey: NativeSecp256k1["ECDH"]["convertKey"] = (...args) => {
        const converted = node.ECDH.convertKey(...args);
        if (failures > 0) return converted;
        failures += 1;
        throw new Error("Failed to convert Buffer to EC_POINT");
      };
      const failing = {
        createECDH: nodeCrypto.createECDH,
        ECDH: { convertKey },
      };
      expect(fastHashToCurve(failing, secret).toHex(true)).toBe(
        hashToCurve(secret).toHex(true),
      );
      expect(failures).toBe(1);
    }
  });

  it.each<[string, () => unknown]>([
    [
      "refuses every point",
      () => {
        throw new Error("ECDH: failed to decode public key");
      },
    ],
    ["returns nothing", () => undefined],
    ["returns another point", () => G.toHex(false)],
  ])("uses cashu-ts when OpenSSL %s", (_, convertKey) => {
    const broken = { createECDH: nodeCrypto.createECDH, ECDH: { convertKey } };
    const secret = utf8ToBytes("secret");
    expect(fastHashToCurve(broken, secret)).toEqual(hashToCurve(secret));
  });
});

describe("isOffCurve", () => {
  const isRejected = (x: bigint): boolean => {
    try {
      pointFromHex(`02${scalarToHex(x)}`);
      return false;
    } catch {
      return true;
    }
  };

  it("agrees with cashu-ts's parser at both ends of the field", () => {
    for (let offset = 0n; offset < 100n; offset += 1n)
      for (const x of [offset, FIELD_PRIME - 1n - offset])
        expect(isOffCurve(x), x.toString(16)).toBe(isRejected(x));
  });

  it("leaves an x past the field that would wrap onto the curve to OpenSSL", () => {
    const wrapped = FIELD_PRIME + 1n;
    expect(isOffCurve(wrapped)).toBe(false);
    expect(() => decompress(node, `02${scalarToHex(wrapped)}`)).toThrow();
  });
});

describe("withoutVerifiedDleqs", () => {
  // https://github.com/cashubtc/nuts/blob/main/legacy/tests/12-tests.md
  const proof: Proof = {
    id: "00882760bfa2eb41",
    amount: Amount.from(1),
    secret: "daf4dd00a2b68a0858a80450f52c8a7d2ccf87d375e43e216e0c571f089f63e9",
    C: "024369d2d22a80ecf78f3937da9d5f30c1b9f74f0c32684d583cca0fa6a61cdcfc",
    dleq: {
      e: "b31e58ac6527f34975ffab13e70a48b6d2b0d35abc4b03f0151f09ee1a9763d4",
      s: "8fbae004c59e754d71df67e392b6ae4e29293113ddc2ec86592a0431d16306d8",
      r: "a6d13fcd7a18442e6076f5e1e7c887ad5de40a019824bdfa9fe740d302e8d861",
    },
  };
  const keyset: HasKeysetKeys = {
    id: proof.id,
    keys: { 1: G.toHex(true) },
  };
  const strip = (proofs: Proof[]) =>
    withoutVerifiedDleqs(node, { mint: "https://m", proofs }, (id) => {
      if (id !== keyset.id) throw new Error("unknown keyset");
      return keyset;
    }).proofs;

  it("drops the DLEQ of the NUT-12 proof vector and nothing else", () => {
    expect(hasValidDleq(proof, keyset)).toBe(true);
    expect(strip([proof])).toEqual(stripDleq([proof]));
  });

  it("leaves every DLEQ it cannot verify to cashu-ts", () => {
    const doubtful: Proof[] = [
      { ...proof, C: G.toHex(true) },
      { ...proof, secret: "another secret" },
      { ...proof, amount: Amount.from(2) },
      { ...proof, id: "00ffffffffffffff" },
      { ...proof, dleq: { e: proof.dleq!.e, s: proof.dleq!.s } },
      ...(["e", "s", "r"] as const).map((field) => ({
        ...proof,
        dleq: { ...proof.dleq!, [field]: scalarToHex(7n) },
      })),
    ];
    expect(strip(doubtful)).toEqual(doubtful);
  });
});

import { base64urlnopad, bech32m, hex } from "@scure/base";
import { encode } from "cbor-x";
import {
  decodePaymentRequest,
  decodePaymentRequestPayload,
  encodeNostrPaymentRequest,
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "./nut18";

const nprofile = "nprofile1qqsyhxk6eexample";

/** As Macadamia copies it; its QR shows the same text in uppercase. */
const macadamiaRequest =
  "creqb1qyqqsdnxv4jk2cmpvcpqqzqqqqqqqqqqqq2sxqqpqqzqqqgqquqgsqgqqyqqyqpqrus58mchzddxujuk58520v7jsjenvw3gnjd6n3txaswg9gglfjmsxqqmq9epsamnwvaz7tmjv4kxz7fwwdhx7un59eek7cmfv9kqxqqnq9epqamnwvaz7tmwdaehgu3wwa5kuegrqqgqzusdwaehxw309ahx7uewd3hkcqcqzuqhy9rhwden5te0wfjkccte9ejxzmt4wvhxjmcdm3zkj";
/** The transport target cashu-ts decodes from `macadamiaRequest`. */
const macadamiaNprofile =
  "nprofile1qqsp7g2raut3xknwfwt2r698k0fgfvek8g5fexafc4nwc8yz5y05edcprpmhxue69uhhyetvv9ujuumwdae8gtnnda3kjctvqyg8wumn8ghj7mn0wd68ytnhd9hx2qgdwaehxw309ahx7uewd3hkcqg5waehxw309aex2mrp0yhxgctdw4eju6t0ae452p";

const textBytes = (text: string) => new TextEncoder().encode(text);

const tlv = (tag: number, value: Uint8Array | string) => {
  const bytes = typeof value === "string" ? textBytes(value) : value;
  return Uint8Array.of(tag, bytes.length >> 8, bytes.length & 0xff, ...bytes);
};

const tagTuple = (...strings: string[]) =>
  Uint8Array.of(
    ...strings.flatMap((text) => [text.length, ...textBytes(text)]),
  );

const u64 = (value: number) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value));
  return bytes;
};

const creqb = (...entries: Uint8Array[]) =>
  bech32m.encode(
    "creqb",
    bech32m.toWords(Uint8Array.of(...entries.flatMap((entry) => [...entry]))),
    false,
  );

describe("encodeNostrPaymentRequest", () => {
  it("encodes a single-use sat request with a NIP-17 nostr transport in a fixed field order", () => {
    const encoded = encodeNostrPaymentRequest({
      amount: 21,
      mintUrls: [" https://mint.example ", "", "https://mint.example"],
      recipientNprofile: nprofile,
      requestId: PaymentRequestId.make("pay-1"),
      description: "Coffee",
    });

    const expected = encode({
      a: 21,
      u: "sat",
      s: true,
      m: ["https://mint.example"],
      t: [{ t: "nostr", a: nprofile, g: [["n", "17"]] }],
      i: "pay-1",
      d: "Coffee",
    });
    expect(encoded).toBe(`creqA${base64urlnopad.encode(expected)}`);
  });
});

describe("decodePaymentRequest", () => {
  it("round-trips what encodeNostrPaymentRequest builds", () => {
    const encoded = encodeNostrPaymentRequest({
      amount: 1000,
      mintUrls: ["https://mint.example"],
      recipientNprofile: nprofile,
      requestId: PaymentRequestId.make("pay-2"),
    });
    expect(decodePaymentRequest(` ${encoded} `)).toEqual({
      encoded,
      amount: 1000,
      unit: "sat",
      singleUse: true,
      mints: ["https://mint.example"],
      description: null,
      id: "pay-2",
      transports: [{ type: "nostr", target: nprofile, tags: [["n", "17"]] }],
      lock: null,
      nutroot: false,
      mintsAdvisory: false,
      methods: [],
    });
  });

  it("reads Macadamia's NUT-26 creqb request in either letter case", () => {
    const expected = {
      amount: 21,
      unit: "sat",
      singleUse: false,
      mints: [],
      mintsAdvisory: false,
      methods: [],
      description: null,
      id: "6feeecaf",
      transports: [{ type: "nostr", target: macadamiaNprofile, tags: [] }],
      lock: null,
      nutroot: false,
    };
    expect(decodePaymentRequest(` ${macadamiaRequest} `)).toEqual({
      encoded: macadamiaRequest,
      ...expected,
    });
    expect(decodePaymentRequest(macadamiaRequest.toUpperCase())).toEqual({
      encoded: macadamiaRequest.toUpperCase(),
      ...expected,
    });
  });

  it("reads every NUT-18 field a creqb request carries", () => {
    const pubkey =
      "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";
    const lockKey = `02${"ab".repeat(32)}`;
    const encoded = creqb(
      tlv(0x01, "pay-3"),
      tlv(0x02, u64(1000)),
      tlv(0x03, Uint8Array.of(0)),
      tlv(0x04, Uint8Array.of(1)),
      tlv(0x05, "https://mint.one"),
      tlv(0x05, "https://mint.two"),
      tlv(0x06, "Coffee"),
      tlv(
        0x07,
        Uint8Array.of(
          ...tlv(0x01, Uint8Array.of(1)),
          ...tlv(0x02, "https://pay.example/3"),
        ),
      ),
      tlv(
        0x07,
        Uint8Array.of(
          ...tlv(0x01, Uint8Array.of(0)),
          ...tlv(0x02, hex.decode(pubkey)),
          ...tlv(0x03, tagTuple("n", "17")),
        ),
      ),
      tlv(
        0x08,
        Uint8Array.of(
          ...tlv(0x01, Uint8Array.of(0)),
          ...tlv(0x02, lockKey),
          ...tlv(0x03, tagTuple("locktime", "1")),
        ),
      ),
      tlv(0x09, Uint8Array.of(1)),
      tlv(0x0a, Uint8Array.of(...tlv(0x01, "bolt11"), ...tlv(0x02, u64(2)))),
      tlv(0x0a, tlv(0x01, "onchain")),
      tlv(0x7f, "ignored"),
      tlv(0x7f, "ignored"),
    );
    expect(decodePaymentRequest(encoded)).toEqual({
      encoded,
      amount: 1000,
      unit: "sat",
      singleUse: true,
      mints: ["https://mint.one", "https://mint.two"],
      mintsAdvisory: true,
      methods: [
        { method: "bolt11", fee: 2 },
        { method: "onchain", fee: 0 },
      ],
      description: "Coffee",
      id: "pay-3",
      transports: [
        { type: "post", target: "https://pay.example/3", tags: [] },
        {
          type: "nostr",
          target:
            "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6",
          tags: [["n", "17"]],
        },
      ],
      lock: { kind: "P2PK", data: lockKey, tags: [["locktime", "1"]] },
      nutroot: false,
    });
  });

  it("flags a nutroot lock in either encoding", () => {
    const receiverKey = `02${"cd".repeat(32)}`;
    const creqA = `creqA${base64urlnopad.encode(
      encode({ a: 5, u: "sat", nutroot: { k: receiverKey } }),
    )}`;
    const creqB = creqb(
      tlv(0x02, u64(5)),
      tlv(0x0b, tlv(0x01, hex.decode(receiverKey))),
    );
    expect(decodePaymentRequest(creqA)).toMatchObject({ nutroot: true });
    expect(decodePaymentRequest(creqB)).toMatchObject({ nutroot: true });
  });

  it("reads an advisory mint list and the payee's melt methods with their fees", () => {
    const encoded = `creqA${base64urlnopad.encode(
      encode({
        a: 10,
        u: "sat",
        m: ["https://mint.example"],
        mp: true,
        sm: [{ mn: "BOLT11", mf: 2 }, { mn: "onchain" }],
      }),
    )}`;
    expect(decodePaymentRequest(encoded)).toMatchObject({
      mintsAdvisory: true,
      methods: [
        { method: "bolt11", fee: 2 },
        { method: "onchain", fee: 0 },
      ],
    });
  });

  it("reads an amountless request without an id, and its NUT-10 lock", () => {
    const pubkey = `02${"ab".repeat(32)}`;
    const encoded = `creqA${base64urlnopad.encode(
      encode({
        u: "sat",
        m: ["https://mint.example"],
        nut10: { k: "P2PK", d: pubkey, t: [["locktime", "1"]] },
      }),
    )}`;
    expect(decodePaymentRequest(encoded)).toMatchObject({
      amount: null,
      id: null,
      transports: [],
      lock: { kind: "P2PK", data: pubkey, tags: [["locktime", "1"]] },
    });
  });

  it("rejects malformed creqb requests", () => {
    const valid = creqb(tlv(0x01, "pay-4"));
    expect(decodePaymentRequest(valid)).toMatchObject({ id: "pay-4" });
    expect(
      decodePaymentRequest(creqb(tlv(0x01, "pay-4"), tlv(0x01, "pay-5"))),
    ).toBeNull();
    expect(
      decodePaymentRequest(creqb(tlv(0x01, "pay-4").subarray(0, 5))),
    ).toBeNull();
    expect(
      decodePaymentRequest(
        creqb(
          tlv(
            0x07,
            Uint8Array.of(
              ...tlv(0x01, Uint8Array.of(0)),
              ...tlv(0x02, "not a key"),
            ),
          ),
        ),
      ),
    ).toBeNull();
    expect(
      decodePaymentRequest(
        bech32m.encode("creqc", bech32m.toWords(tlv(0x01, "pay-4")), false),
      ),
    ).toBeNull();
    expect(
      decodePaymentRequest(
        `${valid.slice(0, 8)}${valid.slice(8).toUpperCase()}`,
      ),
    ).toBeNull();
  });

  it("rejects text that is not a creqA request", () => {
    expect(decodePaymentRequest("cashuBabc")).toBeNull();
    expect(decodePaymentRequest("creqA!!!")).toBeNull();
    expect(
      decodePaymentRequest(`creqA${base64urlnopad.encode(encode({ a: "x" }))}`),
    ).toBeNull();
  });
});

describe("encodePaymentRequestPayload", () => {
  const proofs = [
    { id: "009a1f293253e41e", amount: 4, secret: "s1", C: "02ab" },
  ];

  it("writes the NUT-18 payload JSON that decodePaymentRequestPayload reads back", () => {
    const text = encodePaymentRequestPayload({
      id: PaymentRequestId.make("pay-1"),
      memo: " Coffee ",
      mint: "https://mint.example",
      unit: "sat",
      proofs,
    });
    expect(JSON.parse(text)).toEqual({
      id: "pay-1",
      memo: "Coffee",
      mint: "https://mint.example",
      unit: "sat",
      proofs,
    });
    expect(decodePaymentRequestPayload(text)?.requestId).toBe("pay-1");
  });
});

describe("decodePaymentRequestPayload", () => {
  const payload = {
    id: "pay-1",
    memo: "Coffee",
    mint: "https://mint.example",
    unit: "sat",
    proofs: [
      { id: "009a1f293253e41e", amount: 4, secret: "s1", C: "02ab" },
      { id: "009a1f293253e41e", amount: 1, secret: "s2", C: "02ab" },
    ],
  };

  it("summarizes the payment a payer sends for a request", () => {
    expect(decodePaymentRequestPayload(JSON.stringify(payload))).toEqual({
      requestId: "pay-1",
      mint: "https://mint.example",
      unit: "sat",
      memo: "Coffee",
      amount: 5,
    });
  });

  it("rejects token text and payloads without proofs", () => {
    expect(decodePaymentRequestPayload("cashuBabc")).toBeNull();
    expect(
      decodePaymentRequestPayload(JSON.stringify({ ...payload, proofs: [] })),
    ).toBeNull();
  });
});

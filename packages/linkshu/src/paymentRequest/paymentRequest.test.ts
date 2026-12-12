import { base64urlnopad, bech32m, hex } from "@scure/base";
import { encode } from "cbor-x";
import * as PR from "./index";

const nprof = "nprofile1qqsyhxk6eexample";
const macReq =
  "creqb1qyqqsdnxv4jk2cmpvcpqqzqqqqqqqqqqqq2sxqqpqqzqqqgqquqgsqgqqyqqyqpqrus58mchzddxujuk58520v7jsjenvw3gnjd6n3txaswg9gglfjmsxqqmq9epsamnwvaz7tmjv4kxz7fwwdhx7un59eek7cmfv9kqxqqnq9epqamnwvaz7tmwdaehgu3wwa5kuegrqqgqzusdwaehxw309ahx7uewd3hkcqcqzuqhy9rhwden5te0wfjkccte9ejxzmt4wvhxjmcdm3zkj";
const macNprof =
  "nprofile1qqsp7g2raut3xknwfwt2r698k0fgfvek8g5fexafc4nwc8yz5y05edcprpmhxue69uhhyetvv9ujuumwdae8gtnnda3kjctvqyg8wumn8ghj7mn0wd68ytnhd9hx2qgdwaehxw309ahx7uewd3hkcqg5waehxw309aex2mrp0yhxgctdw4eju6t0ae452p";
const txt = (s: string) => new TextEncoder().encode(s);
const tlv = (tag: number, v: Uint8Array | string) => {
  const b = typeof v === "string" ? txt(v) : v;
  return Uint8Array.of(tag, b.length >> 8, b.length & 0xff, ...b);
};
const cat = (...es: Uint8Array[]) =>
  Uint8Array.of(...es.flatMap((e) => [...e]));
const tagTup = (...ss: string[]) =>
  Uint8Array.of(...ss.flatMap((t) => [t.length, ...txt(t)]));
const u64 = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n));
  return b;
};
const u8 = (n: number) => Uint8Array.of(n);
const creqb = (...es: Uint8Array[]) =>
  bech32m.encode("creqb", bech32m.toWords(cat(...es)), false);
const creqA = (obj: Record<string, unknown>) =>
  `creqA${base64urlnopad.encode(encode(obj))}`;

describe("NUT-18 / NUT-26 payment requests", () => {
  it("encodes NIP-17 creqA, reads Macadamia creqb, and decodes every creqb field", () => {
    const enc = PR.encodeNostrPaymentRequest({
      amount: 21,
      mintUrls: [" https://mint.example ", "", "https://mint.example"],
      recipientNprofile: nprof,
      requestId: PR.PaymentRequestId.make("pay-1"),
      description: "Coffee",
    });
    const expA = creqA({
      a: 21,
      u: "sat",
      s: true,
      m: ["https://mint.example"],
      t: [{ t: "nostr", a: nprof, g: [["n", "17"]] }],
      i: "pay-1",
      d: "Coffee",
    });
    expect(enc).toBe(expA);
    const decA = PR.decodePaymentRequest(` ${enc} `);
    expect(decA?.amount).toBe(21);
    expect(decA?.unit).toBe("sat");
    expect(decA?.singleUse).toBe(true);
    expect(decA?.mints).toEqual(["https://mint.example"]);
    expect(decA?.id).toBe("pay-1");
    expect(decA?.description).toBe("Coffee");
    expect(decA?.transports).toEqual([
      { type: "nostr", target: nprof, tags: [["n", "17"]] },
    ]);
    expect(decA?.lock).toBeNull();
    expect(decA?.nutroot).toBe(false);
    const mac = {
      amount: 21,
      unit: "sat",
      singleUse: false,
      mints: [],
      mintsAdvisory: false,
      methods: [],
      description: null,
      id: "6feeecaf",
      transports: [{ type: "nostr", target: macNprof, tags: [] }],
      lock: null,
      nutroot: false,
    };
    expect(PR.decodePaymentRequest(` ${macReq} `)).toEqual({
      encoded: macReq,
      ...mac,
    });
    expect(PR.decodePaymentRequest(macReq.toUpperCase())).toEqual({
      encoded: macReq.toUpperCase(),
      ...mac,
    });
    const pub =
      "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";
    const lk = `02${"ab".repeat(32)}`;
    const full = PR.decodePaymentRequest(
      creqb(
        tlv(1, "pay-3"),
        tlv(2, u64(1000)),
        tlv(3, u8(0)),
        tlv(4, u8(1)),
        tlv(5, "https://mint.one"),
        tlv(5, "https://mint.two"),
        tlv(6, "Coffee"),
        tlv(7, cat(tlv(1, u8(1)), tlv(2, "https://pay.example/3"))),
        tlv(
          7,
          cat(
            tlv(1, u8(0)),
            tlv(2, hex.decode(pub)),
            tlv(3, tagTup("n", "17")),
          ),
        ),
        tlv(8, cat(tlv(1, u8(0)), tlv(2, lk), tlv(3, tagTup("locktime", "1")))),
        tlv(9, u8(1)),
        tlv(10, cat(tlv(1, "bolt11"), tlv(2, u64(2)))),
        tlv(10, tlv(1, "onchain")),
        tlv(0x7f, "ignored"),
      ),
    );
    expect(full?.id).toBe("pay-3");
    expect(full?.amount).toBe(1000);
    expect(full?.unit).toBe("sat");
    expect(full?.singleUse).toBe(true);
    expect(full?.mints).toEqual(["https://mint.one", "https://mint.two"]);
    expect(full?.mintsAdvisory).toBe(true);
    expect(full?.methods).toEqual([
      { method: "bolt11", fee: 2 },
      { method: "onchain", fee: 0 },
    ]);
    expect(full?.description).toBe("Coffee");
    expect(full?.transports).toEqual([
      { type: "post", target: "https://pay.example/3", tags: [] },
      {
        type: "nostr",
        target:
          "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6",
        tags: [["n", "17"]],
      },
    ]);
    expect(full?.lock).toEqual({
      kind: "P2PK",
      data: lk,
      tags: [["locktime", "1"]],
    });
    expect(full?.nutroot).toBe(false);
  });
  it("handles nutroot, advisory mints/methods, amountless NUT-10 locks, malformed creqb, and payloads", () => {
    const key = `02${"cd".repeat(32)}`;
    const rA = PR.decodePaymentRequest(
      creqA({ a: 5, u: "sat", nutroot: { k: key } }),
    );
    const rB = PR.decodePaymentRequest(
      creqb(tlv(2, u64(5)), tlv(11, tlv(1, hex.decode(key)))),
    );
    expect(rA?.nutroot).toBe(true);
    expect(rB?.nutroot).toBe(true);
    const adv = PR.decodePaymentRequest(
      creqA({
        a: 10,
        u: "sat",
        m: ["https://m"],
        mp: true,
        sm: [{ mn: "BOLT11", mf: 2 }, { mn: "onchain" }],
      }),
    );
    expect(adv?.mintsAdvisory).toBe(true);
    expect(adv?.methods).toEqual([
      { method: "bolt11", fee: 2 },
      { method: "onchain", fee: 0 },
    ]);
    const lkd = PR.decodePaymentRequest(
      creqA({
        u: "sat",
        m: ["https://m"],
        nut10: { k: "P2PK", d: key, t: [["locktime", "1"]] },
      }),
    );
    expect(lkd?.amount).toBeNull();
    expect(lkd?.id).toBeNull();
    expect(lkd?.transports).toEqual([]);
    expect(lkd?.lock).toEqual({
      kind: "P2PK",
      data: key,
      tags: [["locktime", "1"]],
    });
    const valid = creqb(tlv(1, "pay-4"));
    expect(PR.decodePaymentRequest(valid)?.id).toBe("pay-4");
    for (const bad of [
      creqb(tlv(1, "pay-4"), tlv(1, "pay-5")),
      creqb(tlv(1, "pay-4").subarray(0, 5)),
      creqb(tlv(7, cat(tlv(1, u8(0)), tlv(2, "not a key")))),
      bech32m.encode("creqc", bech32m.toWords(tlv(1, "pay-4")), false),
      `${valid.slice(0, 8)}${valid.slice(8).toUpperCase()}`,
    ])
      expect(PR.decodePaymentRequest(bad)).toBeNull();
    const proofs = [
      { id: "009a1f293253e41e", amount: 4, secret: "s1", C: "02ab" },
    ];
    const text = PR.encodePaymentRequestPayload({
      id: PR.PaymentRequestId.make("pay-1"),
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
    expect(PR.decodePaymentRequestPayload(text)?.requestId).toBe("pay-1");
    expect(PR.decodePaymentRequestPayload("cashuBabc")).toBeNull();
    const empty = JSON.stringify({
      id: "pay-1",
      mint: "https://m",
      unit: "sat",
      proofs: [],
    });
    expect(PR.decodePaymentRequestPayload(empty)).toBeNull();
  });
  it("parses/builds/picks BIP-321 URIs and enforces POST URL policy", async () => {
    const p = PR.parseBip321Uri(
      "bitcoin:bc1pxez34ml0ngfcm9cw9n5yept8dc63vxqkvpqdr8um24682wpdxy3sa5shar?ark=ark1pu6h&lightning=lnbc11110n1abc&amount=0.00001111",
    );
    expect(p?.address).toBe(
      "bc1pxez34ml0ngfcm9cw9n5yept8dc63vxqkvpqdr8um24682wpdxy3sa5shar",
    );
    expect(p?.amountSat).toBe(1111);
    expect(p?.lightning).toBe("lnbc11110n1abc");
    expect(p?.extensions).toEqual({ ark: "ark1pu6h" });
    for (const bad of ["abc", "-1", ""])
      expect(
        PR.parseBip321Uri(`bitcoin:bc1qabc?amount=${bad}`)?.amountSat,
      ).toBeNull();
    const uri = PR.buildBip321PaymentUri({
      lightning: "lightning:lnbc1abc",
      creq: "creqAabc123",
    });
    expect(uri).toBe("bitcoin:?lightning=lnbc1abc&creq=creqAabc123");
    const creqbU =
      "CREQB1QYQQWER9D4HNZV3NQGQQSQQQQQQQQQQRAQPSQQGQQSQQZQG9QQVXSAR5WPEN5TE0D45KUAPWV4UXZMTSD3JJUCM0D5RQQRJRDANXVET9YPCXZ7TDV4H8GXHR3TQ";
    const pick = (u: string, canPay?: () => boolean) => {
      const parsed = PR.parseBip321Uri(u);
      assert(parsed !== null);
      return PR.pickBip321PayableLeg(
        parsed,
        canPay ? { canPayCashuRequest: canPay } : undefined,
      );
    };
    expect(pick(uri ?? "", () => false)).toEqual({
      kind: "lightning",
      value: "lnbc1abc",
    });
    expect(pick("bitcoin:bc1qabc?creq=creqAabc123", () => false)).toEqual({
      kind: "cashu-request",
      value: "creqAabc123",
    });
    expect(pick(`bitcoin:?lightning=lnbc1abc&creq=${creqbU}`)).toEqual({
      kind: "cashu-request",
      value: creqbU,
    });
    expect(pick("bitcoin:alice@example.com")).toEqual({
      kind: "ln-address",
      value: "alice@example.com",
    });
    for (const url of [
      "ftp://pay.example",
      "javascript:alert(1)",
      "not a url",
      "",
    ])
      expect(PR.isAllowedPaymentRequestPostUrl(url, { allowHttp: true })).toBe(
        false,
      );
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const send: typeof globalThis.fetch = async (input, init) => (
      calls.push({ url: String(input), init }),
      new Response(null, { status: 200 })
    );
    const payload = {
      id: PR.PaymentRequestId.make("req-1"),
      memo: "coffee",
      mint: "https://mint.example",
      unit: "sat",
      proofs: [
        {
          id: "00ad268c4d1f5826",
          amount: 8,
          secret: "secret",
          C: "02" + "ab".repeat(32),
        },
      ],
    };
    const post = (url: string, allowHttp?: boolean) =>
      PR.postPaymentRequestPayload({
        url,
        payload,
        fetch: send,
        ...(allowHttp ? { allowHttp } : {}),
      });
    expect(await post("http://pay.example/req")).toEqual({
      _tag: "InsecureUrl",
    });
    expect(calls).toEqual([]);
    expect(await post("https://pay.example/req")).toEqual({
      _tag: "Delivered",
    });
    expect(calls[0]?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(payload);
    expect(await post("http://localhost:3338/req", true)).toEqual({
      _tag: "Delivered",
    });
  });
});

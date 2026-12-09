import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { describe, expect, it } from "vitest";
import { encode } from "cbor-x";
import { nip19 } from "nostr-tools";
import {
  buildCashuPaymentRequestMessage,
  buildLinkyPaymentRequestDeclineMessage,
  parseCashuPaymentRequestMessage,
  parseLinkyPaymentRequestDeclineMessage,
} from "./paymentRequestMessage";
import { encodeBase64Url } from "../utils/base64";

describe("paymentRequestMessage", () => {
  it("round-trips a cashu payment request message", () => {
    // parseCashuPaymentRequestMessage validates the pubkey is on-curve, so the
    // fixture must be a real one (getPublicKey of the all-ones secret key).
    const recipientPubkey =
      "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f";
    const recipientNprofile = nip19.nprofileEncode({
      pubkey: recipientPubkey,
      relays: ["wss://relay.damus.io"],
    });

    const message = buildCashuPaymentRequestMessage({
      amount: 21000,
      description: "Payment request from Linky chat.",
      mintUrls: ["https://mint.example"],
      recipientNprofile,
      requestId: PaymentRequestId.make("request-1"),
    });

    const parsed = parseCashuPaymentRequestMessage(message);

    expect(parsed).not.toBeNull();
    expect(parsed?.amount).toBe(21000);
    expect(parsed?.description).toBe("Payment request from Linky chat.");
    expect(parsed?.mintUrls).toEqual(["https://mint.example"]);
    expect(parsed?.requestId).toBe("request-1");
    expect(parsed?.transportNprofile).toBe(recipientNprofile);
    expect(parsed?.transportPubkeyHex).toBe(recipientPubkey);
    expect(parsed?.unit).toBe("sat");
  });

  it("parses a cashu payment request with HTTP POST transport", () => {
    const message = `creqA${encodeBase64Url(
      encode({
        a: 21,
        u: "sat",
        m: ["https://mint.example"],
        t: [
          {
            t: "post",
            a: "https://pay.example/request-1",
          },
        ],
      }),
    )}`;

    const parsed = parseCashuPaymentRequestMessage(message);

    expect(parsed?.amount).toBe(21);
    expect(parsed?.transportNprofile).toBeNull();
    expect(parsed?.transportPostUrl).toBe("https://pay.example/request-1");
    expect(parsed?.transportPubkeyHex).toBeNull();
  });

  it("takes the first usable transport in the request's order, and the melt fee owed outside its mints", () => {
    const nprofile = nip19.nprofileEncode({
      pubkey:
        "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
      relays: ["wss://relay.example"],
    });
    const parse = (fields: Record<string, unknown>) =>
      parseCashuPaymentRequestMessage(
        `creqA${encodeBase64Url(encode({ a: 21, u: "sat", ...fields }))}`,
      );

    expect(
      parse({
        t: [
          { t: "post", a: "https://pay.example/1" },
          { t: "nostr", a: nprofile },
        ],
        m: ["https://mint.example"],
        mp: true,
        sm: [
          { mn: "bolt12", mf: 1 },
          { mn: "bolt11", mf: 3 },
        ],
      }),
    ).toMatchObject({
      preferredTransport: "post",
      transportRelays: ["wss://relay.example"],
      mintsAdvisory: true,
      outsideMintFee: 3,
    });
    expect(
      parse({
        t: [
          { t: "nostr", a: "not-an-nprofile" },
          { t: "nostr", a: nprofile },
        ],
        sm: [{ mn: "onchain", mf: 5 }, { mn: "bolt12" }],
      }),
    ).toMatchObject({
      preferredTransport: "nostr",
      transportNprofile: nprofile,
      outsideMintFee: 5,
    });
  });

  it("pays a nostr transport only when it accepts NIP-17 or names no NIPs", () => {
    const nprofile = nip19.nprofileEncode({
      pubkey:
        "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
      relays: ["wss://relay.example"],
    });
    const parse = (...transports: Record<string, unknown>[]) =>
      parseCashuPaymentRequestMessage(
        `creqA${encodeBase64Url(encode({ a: 21, u: "sat", t: transports }))}`,
      );
    const post = { t: "post", a: "https://pay.example/1" };

    expect(
      parse({ t: "nostr", a: nprofile, g: [["n", "04"]] }, post),
    ).toMatchObject({
      preferredTransport: "post",
      transportNprofile: null,
      transportPostUrl: "https://pay.example/1",
    });
    expect(parse({ t: "nostr", a: nprofile, g: [["n", "04"]] })).toMatchObject({
      preferredTransport: null,
      transportNprofile: null,
    });
    expect(
      parse(
        {
          t: "nostr",
          a: nprofile,
          g: [
            ["n", "04"],
            ["n", "17"],
          ],
        },
        post,
      ),
    ).toMatchObject({
      preferredTransport: "nostr",
      transportNprofile: nprofile,
    });
    expect(parse({ t: "nostr", a: nprofile }, post)).toMatchObject({
      preferredTransport: "nostr",
      transportNprofile: nprofile,
    });
    expect(
      parse({ t: "nostr", a: nprofile, g: [["x", "other"]] }, post),
    ).toMatchObject({
      preferredTransport: "nostr",
      transportNprofile: nprofile,
    });
  });

  it("parses Macadamia's NUT-26 creqb request", () => {
    const message =
      "CREQB1QYQQSDNXV4JK2CMPVCPQQZQQQQQQQQQQQQ2SXQQPQQZQQQGQQUQGSQGQQYQQYQPQRUS58MCHZDDXUJUK58520V7JSJENVW3GNJD6N3TXASWG9GGLFJMSXQQMQ9EPSAMNWVAZ7TMJV4KXZ7FWWDHX7UN59EEK7CMFV9KQXQQNQ9EPQAMNWVAZ7TMWDAEHGU3WWA5KUEGRQQGQZUSDWAEHXW309AHX7UEWD3HKCQCQZUQHY9RHWDEN5TE0WFJKCCTE9EJXZMT4WVHXJMCDM3ZKJ";

    expect(parseCashuPaymentRequestMessage(message)).toMatchObject({
      amount: 21,
      encodedRequest: message,
      mintUrls: [],
      preferredTransport: "nostr",
      requestId: "6feeecaf",
      transportPubkeyHex:
        "1f2143ef17135a6e4b96a1e8a7b3d284b3363a289c9ba9c566ec1c82a11f4cb7",
      transportRelays: [
        "wss://relay.snort.social",
        "wss://nostr.wine",
        "wss://nos.lol",
        "wss://relay.damus.io",
      ],
    });
  });

  it("refuses a request asking for nutroot outputs, which Linky cannot build", () => {
    const message = `creqA${encodeBase64Url(
      encode({ a: 21, u: "sat", nutroot: { k: `02${"cd".repeat(32)}` } }),
    )}`;

    expect(parseCashuPaymentRequestMessage(message)).toBeNull();
  });

  it("parses a payment request decline marker", () => {
    const message = buildLinkyPaymentRequestDeclineMessage("rumor-123");

    expect(parseLinkyPaymentRequestDeclineMessage(message)).toEqual({
      requestRumorId: "rumor-123",
    });
  });
});

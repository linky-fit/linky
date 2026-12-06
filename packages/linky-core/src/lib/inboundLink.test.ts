import { createId } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import { buildCashuToken } from "../testing/cashuToken";
import {
  readAddContactNpubFromHash,
  readInboundFragment,
  readInboundUrl,
  readLinkauthLinkFromHash,
} from "./inboundLink";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const NOSTR_CONNECT = `nostrconnect://${"a".repeat(64)}?relay=wss%3A%2F%2Frelay.example&secret=s3cret&name=Site&url=https%3A%2F%2Fsite.example`;
const INVOICE = "lnbcrt10u1pjexample";

describe("readAddContactNpubFromHash", () => {
  it("reads a valid npub in any case", () => {
    expect(readAddContactNpubFromHash(`#add/${NPUB}`)).toBe(NPUB);
    expect(readAddContactNpubFromHash(`#add/${NPUB.toUpperCase()}`)).toBe(NPUB);
  });

  it("rejects anything that is not one valid npub", () => {
    expect(readAddContactNpubFromHash(`#add/${NPUB.slice(0, -1)}x`)).toBeNull();
    expect(readAddContactNpubFromHash(`#add/${NPUB}/chat`)).toBeNull();
    expect(readAddContactNpubFromHash(`#contact/${NPUB}`)).toBeNull();
  });
});

describe("readLinkauthLinkFromHash", () => {
  it("keeps the fragment as the signer parses it", () => {
    expect(readLinkauthLinkFromHash("#linkauth?o=x&n=y")).toBe(
      "linkauth?o=x&n=y",
    );
    expect(readLinkauthLinkFromHash("#linkauth")).toBeNull();
  });
});

describe("readInboundFragment", () => {
  it("hands a tapped notification's target on, whatever screen its hash names", () => {
    const detail = JSON.stringify({ route: "#wallet", outerEventId: "a" });
    expect(
      readInboundFragment(
        `#wallet?${new URLSearchParams({ notificationOpen: detail })}`,
      ),
    ).toEqual({ _tag: "NotificationOpen", detail });
    expect(readInboundFragment("#contacts?other=1")).toEqual({
      _tag: "Route",
      route: "contacts",
    });
  });

  it("reads a shared profile link", () => {
    expect(readInboundFragment(`#add/${NPUB}`)).toEqual({
      _tag: "SharedProfile",
      npub: NPUB,
    });
  });

  it("hands a site's login on as typed text, raw or percent-encoded", () => {
    expect(readInboundFragment(`#${NOSTR_CONNECT}`)).toEqual({
      _tag: "Text",
      text: NOSTR_CONNECT,
    });
    expect(
      readInboundFragment(`#${encodeURIComponent(NOSTR_CONNECT)}`),
    ).toEqual({ _tag: "Text", text: NOSTR_CONNECT });
    expect(readInboundFragment("#linkauth?o=x&n=y")).toEqual({
      _tag: "Text",
      text: "linkauth?o=x&n=y",
    });
  });

  it("finds a token anywhere in the fragment, as the cashu page and the protocol handler send it", () => {
    const token = buildCashuToken();
    const asText = { _tag: "Text", text: `cashu:${token}` };
    expect(
      readInboundFragment(`#wallet?cashu=${encodeURIComponent(token)}`),
    ).toEqual(asText);
    expect(
      readInboundFragment(
        `#wallet?cashu=${encodeURIComponent(`web+cashu:${token}`)}`,
      ),
    ).toEqual(asText);
    expect(readInboundFragment(`#${token}`)).toEqual(asText);
  });

  it("opens the payment screens the Vite hash router opens with a payload", () => {
    expect(readInboundFragment(`#payinvoice/${INVOICE}`)).toEqual({
      _tag: "Destination",
      destination: { route: "lnInvoicePay", invoice: INVOICE },
    });
    expect(
      readInboundFragment(`#payln/${encodeURIComponent("alice@linky.fit")}`),
    ).toEqual({
      _tag: "Destination",
      destination: { route: "lnAddressPay", lnAddress: "alice@linky.fit" },
    });
    const spd = "SPD*1.0*ACC:CZ5855000000001265098001*AM:100*CC:CZK";
    for (const suffix of ["", "/edit"])
      expect(
        readInboundFragment(
          `#wallet/bank-payment/${encodeURIComponent(spd)}${suffix}`,
        ),
      ).toEqual({
        _tag: "Destination",
        destination: { route: "bankPayment", spdPayload: spd },
      });
    expect(
      readInboundFragment("#wallet/onchain/send?address=bcrt1qxyz&amount=5000"),
    ).toEqual({
      _tag: "Destination",
      destination: {
        route: "onchainSend",
        payoutAddress: "bcrt1qxyz",
        amount: 5000,
      },
    });
    expect(
      readInboundFragment("#wallet/onchain/send?address=bcrt1qxyz&amount=-1"),
    ).toEqual({
      _tag: "Destination",
      destination: { route: "onchainSend", payoutAddress: "bcrt1qxyz" },
    });
  });

  it("reads an old link to a new recurring payment as its prefill, only with a valid contact id", () => {
    const contactId = createId<"Contact">();
    expect(
      readInboundFragment(
        `#wallet/recurring/new?contact=${contactId}&amount=10`,
      ),
    ).toEqual({
      _tag: "Destination",
      destination: { route: "recurringPaymentNew", contactId, amountSat: 10 },
    });
    expect(
      readInboundFragment(
        `#wallet/recurring/new?contact=${contactId}&amount=1.5`,
      ),
    ).toEqual({
      _tag: "Destination",
      destination: { route: "recurringPaymentNew", contactId, amountSat: null },
    });
    for (const contact of ["", "not-an-id", `${contactId}x`])
      expect(
        readInboundFragment(
          `#wallet/recurring/new?contact=${contact}&amount=10`,
        ),
      ).toEqual({ _tag: "Route", route: "wallet/recurring/new" });
  });

  it("names any other fragment as the screen of its hash, without its query", () => {
    expect(readInboundFragment("#wallet")).toEqual({
      _tag: "Route",
      route: "wallet",
    });
    expect(readInboundFragment("#contacts?ref=x")).toEqual({
      _tag: "Route",
      route: "contacts",
    });
    expect(readInboundFragment("#wallet/bank-payment/new")).toEqual({
      _tag: "Route",
      route: "wallet/bank-payment/new",
    });
    expect(readInboundFragment("#wallet/onchain/send")).toEqual({
      _tag: "Route",
      route: "wallet/onchain/send",
    });
    expect(readInboundFragment("#")).toEqual({ _tag: "Route", route: "" });
    expect(readInboundFragment("")).toBeNull();
  });
});

describe("readInboundUrl", () => {
  it("reads the schemes the Capacitor shell registers, with and without slashes", () => {
    const token = buildCashuToken();
    for (const url of [`nostr://${NPUB}`, `nostr:${NPUB}`])
      expect(readInboundUrl(url)).toEqual({
        _tag: "Text",
        text: `nostr:${NPUB}`,
      });
    for (const url of [`cashu://${token}`, `cashu:${token}`])
      expect(readInboundUrl(url)).toEqual({
        _tag: "Text",
        text: `cashu:${token}`,
      });
    expect(readInboundUrl(NOSTR_CONNECT)).toEqual({
      _tag: "Text",
      text: NOSTR_CONNECT,
    });
  });

  it("reads a linky link as a web link's fragment", () => {
    expect(readInboundUrl(`linky://add/${NPUB}`)).toEqual({
      _tag: "SharedProfile",
      npub: NPUB,
    });
    expect(readInboundUrl(`linky://#add/${NPUB}`)).toEqual({
      _tag: "SharedProfile",
      npub: NPUB,
    });
    expect(readInboundUrl("linky://chat/raw-contact-id")).toEqual({
      _tag: "Route",
      route: "chat/raw-contact-id",
    });
    expect(readInboundUrl(`linky://payinvoice/${INVOICE}`)).toEqual({
      _tag: "Destination",
      destination: { route: "lnInvoicePay", invoice: INVOICE },
    });
  });

  it("leaves other URLs alone", () => {
    expect(readInboundUrl("https://example.com/#add/x")).toBeNull();
    expect(readInboundUrl("nostr://not-an-npub")).toBeNull();
    expect(readInboundUrl("cashu://not-a-token")).toBeNull();
    expect(
      readInboundUrl("exp+linky://expo-development-client/?url=x"),
    ).toBeNull();
  });
});

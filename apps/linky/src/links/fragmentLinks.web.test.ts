// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { acceptStartFragment } from "./fragmentLinks.web";
import { inboundLinks } from "./pendingLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
afterEach(() => {
  inboundLinks.reset();
  window.history.replaceState(null, "", "/");
});

describe("acceptStartFragment", () => {
  it("strips every fragment from the address bar and queues it", () => {
    const fragments = [
      "#chat/raw-contact-id",
      "#wallet/history?ref=raw",
      `#add/${NPUB}`,
      "#cashuBo2FteCJodHRwOi8vbG9jYWxob3N0OjMzMzhhdWNzYXRhdIGiYWlIAJ",
      "#linkauth?secret=raw",
      "#nostrconnect://abcd?relay=wss%3A%2F%2Fr&secret=raw",
      "#wallet/onchain/send?address=bc1qraw&amount=21",
      "#payinvoice/lnbcrt50n1raw",
      "#payln/raw%40example.com",
      "#wallet/bank-payment/SPD*1.0*ACC:CZ6508000000192000145399*AM:1",
      "#nowhere/raw",
    ];
    for (const fragment of fragments) {
      window.history.replaceState(null, "", `/wallet?q=1${fragment}`);
      acceptStartFragment("test-salt");
      expect(window.location.href).toBe(`${window.location.origin}/wallet?q=1`);
      expect(inboundLinks.take(() => true)?.link).not.toBeUndefined();
    }
  });
});

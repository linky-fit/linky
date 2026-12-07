import { getPublicKey } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { fetchDomainDocument } from "./fetchDomain.js";
import {
  AUDIENCE,
  documentFor,
  fakeFetch,
  newKey,
  serving,
} from "./testing/fixtures.js";

const pubkey = getPublicKey(newKey());

describe("fetchDomainDocument", () => {
  it("loads the well-known file without credentials, redirects or referrer", async () => {
    const { fetch, requests } = serving(documentFor(pubkey));
    const result = await fetchDomainDocument(`${AUDIENCE}/some/page`, {
      fetch,
    });
    expect(result).toMatchObject({
      ok: true,
      domain: { name: "Shop", pubkey },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`${AUDIENCE}/.well-known/linkauth.json`);
    expect(requests[0]?.init).toMatchObject({
      method: "GET",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses an origin that is not an acceptable site without fetching", async () => {
    const { fetch, requests } = serving(documentFor(pubkey));
    for (const origin of [
      "http://shop.example",
      "javascript:alert(1)",
      "https://a:b@shop.example",
      "nope",
    ]) {
      expect(await fetchDomainDocument(origin, { fetch })).toEqual({
        ok: false,
        reason: "invalid-origin",
      });
    }
    expect(requests).toHaveLength(0);
  });

  it("refuses a body over 4096 bytes, declared or streamed", async () => {
    const big = JSON.stringify(documentFor(pubkey, { name: "x".repeat(5000) }));
    const streamed = fakeFetch(big);
    expect(
      await fetchDomainDocument(AUDIENCE, { fetch: streamed.fetch }),
    ).toEqual({ ok: false, reason: "too-large" });
    const declared = fakeFetch(
      () => new Response("{}", { headers: { "content-length": "99999" } }),
    );
    expect(
      await fetchDomainDocument(AUDIENCE, { fetch: declared.fetch }),
    ).toEqual({ ok: false, reason: "too-large" });
  });

  it("reports invalid-json for a body that is not JSON", async () => {
    const { fetch } = fakeFetch("<html>");
    expect(await fetchDomainDocument(AUDIENCE, { fetch })).toEqual({
      ok: false,
      reason: "invalid-json",
    });
  });

  it("reports a cross-origin callback as an invalid document", async () => {
    const { fetch } = serving(
      documentFor(pubkey, { callbacks: ["https://evil.example/cb"] }),
    );
    expect(await fetchDomainDocument(AUDIENCE, { fetch })).toEqual({
      ok: false,
      reason: "invalid-document:bad-callbacks",
    });
  });
});

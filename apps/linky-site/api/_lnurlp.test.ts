import { beforeEach, describe, expect, it, vi } from "vitest";
import appHandler from "../../linky/api/lnurlp.js";
import siteHandler from "./lnurlp.js";
import userHandler from "./lnurlp/[user].js";

const { lookup, undiciFetch } = vi.hoisted(() => ({
  lookup:
    vi.fn<(h: string) => Promise<{ address: string; family: number }[]>>(),
  undiciFetch: vi.fn<(url: URL) => Promise<Response>>(),
}));
vi.mock("node:dns", () => ({ promises: { lookup } }));
vi.mock("undici/index.js", () => ({
  Agent: class {
    close = async (): Promise<void> => {};
  },
  fetch: undiciFetch,
}));

const invoke = async (
  handler: typeof siteHandler,
  query: Record<string, string>,
  headers: Record<string, string> = {},
) => {
  const s = { status: 0, body: "", headers: new Headers() };
  await handler(
    { method: "GET", query, headers },
    {
      setHeader: (n, v) => s.headers.set(n, v),
      status: (code) => ({
        json: (b) => void ((s.status = code), (s.body = JSON.stringify(b))),
        send: (b) => void ((s.status = code), (s.body = b)),
      }),
    },
  );
  return s;
};
const jsonRes = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.resetAllMocks();
  lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

describe("lnurlp handler", () => {
  it.each(
    "alice alice@example.com#ignored alice@127.0.0.1 alice@localhost alice@example.com:8443".split(
      " ",
    ),
  )("answers 400 for %s without resolving anything", async (address) => {
    const s = await invoke(siteHandler, { address });
    expect([s.status, JSON.parse(s.body)]).toEqual([
      400,
      { error: "Invalid lightning address" },
    ]);
    expect(lookup).not.toHaveBeenCalled();
    expect(undiciFetch).not.toHaveBeenCalled();
  });

  it("rejects a host that resolves to loopback before any connection", async () => {
    lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const s = await invoke(siteHandler, { address: "alice@127.0.0.1.nip.io" });
    expect([s.status, JSON.parse(s.body)]).toEqual([
      502,
      { error: "Proxy fetch failed" },
    ]);
    expect(lookup).toHaveBeenCalledWith("127.0.0.1.nip.io", { all: true });
    expect(undiciFetch).not.toHaveBeenCalled();
  });

  it("rejects a callback that resolves to a private address", async () => {
    lookup.mockImplementation(async (h) => [
      {
        address: h === "pay.example.com" ? "93.184.216.34" : "10.0.0.5",
        family: 4,
      },
    ]);
    undiciFetch.mockResolvedValueOnce(
      jsonRes({ callback: "https://10.0.0.5.nip.io/cb" }),
    );
    expect(
      (
        await invoke(siteHandler, {
          address: "alice@pay.example.com",
          amount: "1000",
        })
      ).status,
    ).toBe(502);
    expect(undiciFetch).toHaveBeenCalledTimes(1);
  });
});

describe("linky.fit lnurlp proxy", () => {
  it("rewrites the callback and the LUD-16 identifier, keeping other fields and entries", async () => {
    undiciFetch.mockResolvedValue(
      jsonRes({
        tag: "payRequest",
        callback: "https://npub.linky.fit/.well-known/lnurlp/Alice",
        minSendable: 1000,
        maxSendable: 100000000,
        allowsNostr: true,
        nostrPubkey: "f".repeat(64),
        metadata: JSON.stringify([
          ["text/plain", "Neat!"],
          ["text/identifier", "Alice@npub.linky.fit"],
          ["x-extension", { any: "json" }, 3],
        ]),
      }),
    );
    const req = JSON.parse(
      (
        await invoke(
          userHandler,
          { user: "Alice" },
          { host: "staging.linky.fit" },
        )
      ).body,
    );
    expect(req).toMatchObject({
      callback: "https://staging.linky.fit/.well-known/lnurlp/Alice",
      minSendable: 1000,
      maxSendable: 100000000,
      allowsNostr: true,
      nostrPubkey: "f".repeat(64),
    });
    expect(JSON.parse(String(req.metadata))).toEqual([
      ["text/plain", "Neat!"],
      ["text/identifier", "alice@staging.linky.fit"],
      ["x-extension", { any: "json" }, 3],
    ]);
  });

  it("leaves metadata that is not JSON unchanged", async () => {
    undiciFetch.mockResolvedValue(
      jsonRes({ tag: "payRequest", metadata: "not json" }),
    );
    expect(
      JSON.parse(
        (await invoke(userHandler, { user: "alice" }, { host: "linky.fit" }))
          .body,
      ).metadata,
    ).toBe("not json");
  });

  it("passes the invoice response through untouched", async () => {
    const invoice = {
      pr: "lnbc1...",
      metadata: JSON.stringify([["text/identifier", "alice@npub.linky.fit"]]),
      callback: "https://npub.linky.fit/cb",
    };
    undiciFetch.mockResolvedValue(jsonRes(invoice));
    const nostr = JSON.stringify({ kind: 9734, tags: [] });
    expect(
      JSON.parse(
        (
          await invoke(
            userHandler,
            { user: "alice", amount: "21000", nostr },
            { host: "linky.fit" },
          )
        ).body,
      ),
    ).toEqual(invoice);
    const url = undiciFetch.mock.calls[0]?.[0];
    expect([
      url?.pathname,
      url?.searchParams.get("amount"),
      url?.searchParams.get("nostr"),
    ]).toEqual(["/.well-known/lnurlp/alice", "21000", nostr]);
  });
});

for (const [name, handler, query] of [
  ["site", siteHandler, { address: "alice@example.com" }],
  ["app", appHandler, { url: "https://example.com/lnurl" }],
] satisfies [string, typeof siteHandler, Record<string, string>][]) {
  describe(`${name} LNURL proxy security`, () => {
    const run = (origin?: string) =>
      invoke(handler, query, origin ? { origin } : {});

    it.each(["<html><script>alert(1)</script></html>", "null"])(
      "does not reflect non-object JSON or HTML: %s",
      async (body) => {
        undiciFetch.mockResolvedValue(
          new Response(body, { headers: { "content-type": "text/html" } }),
        );
        const s = await run();
        expect([
          s.status,
          s.headers.get("Content-Type"),
          s.headers.get("X-Content-Type-Options"),
        ]).toEqual([502, "application/json; charset=utf-8", "nosniff"]);
        expect(s.body).not.toContain("<script>");
      },
    );

    it("re-serializes JSON with fixed safe headers even if the upstream claims HTML", async () => {
      undiciFetch.mockResolvedValue(
        new Response(' { "status" : "OK" } ', {
          headers: { "content-type": "text/html" },
        }),
      );
      const s = await run();
      expect([
        s.status,
        s.body,
        s.headers.get("Content-Type"),
        s.headers.get("X-Content-Type-Options"),
        s.headers.get("Cache-Control"),
      ]).toEqual([
        200,
        '{"status":"OK"}',
        "application/json; charset=utf-8",
        "nosniff",
        "no-store",
      ]);
    });

    it("rejects private DNS answers before connecting", async () => {
      lookup.mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
      expect((await run()).status).toBe(502);
      expect(undiciFetch).not.toHaveBeenCalled();
    });

    it("rejects redirects to private networks", async () => {
      undiciFetch.mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/admin" },
        }),
      );
      expect((await run()).status).toBe(502);
      expect(undiciFetch).toHaveBeenCalledTimes(1);
    });

    it("does not grant CORS access to arbitrary origins", async () => {
      undiciFetch.mockResolvedValue(new Response('{"status":"OK"}'));
      expect(
        (await run("https://attacker.example")).headers.get(
          "Access-Control-Allow-Origin",
        ),
      ).toBeNull();
    });

    it("caps the decoded response body", async () => {
      undiciFetch.mockResolvedValue(
        new Response(JSON.stringify({ data: "a".repeat(65536) })),
      );
      expect((await run()).status).toBe(502);
    });
  });
}

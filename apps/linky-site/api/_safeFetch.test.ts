import { describe, expect, it } from "vitest";
import * as SF from "./_safeFetch.js";

describe("isPublicAddress", () => {
  it.each(
    "127.0.0.1 10.1.2.3 169.254.169.254 100.64.0.1 ::1 ::ffff:127.0.0.1 64:ff9b::7f00:1 2002:7f00:1::1 fe80::1%eth0 fc00:: not-an-ip".split(
      " ",
    ),
  )("rejects %s", (ip) => expect(SF.isPublicAddress(ip)).toBe(false));
});

describe("isAllowedTarget", () => {
  it.each(
    "http://pay.example.com/.well-known/lnurlp/alice https://127.0.0.1/.well-known/lnurlp/alice https://localhost/.well-known/lnurlp/alice https://wallet.localhost/x https://printer.local/x https://metadata.internal/x https://pay.example.com:8443/x https://user:pw@pay.example.com/x https://nodots/x".split(
      " ",
    ),
  )("rejects %s", (url) =>
    expect(SF.isAllowedTarget(new URL(url))).toBe(false),
  );
});

const fake = (
  addrs: Record<string, string[]>,
  resps: Record<string, Partial<SF.HopResponse>> = {},
): SF.Transport & { requested: string[] } => {
  const requested: string[] = [];
  return {
    requested,
    lookup: async (h) =>
      (addrs[h] ?? []).map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    request: async (url) => {
      requested.push(url.href);
      const res = resps[url.href];
      if (!res) throw new Error(`unexpected request to ${url.href}`);
      return {
        status: 200,
        text: "",
        contentType: null,
        location: null,
        ...res,
      };
    },
  };
};
const redir = (location: string): Partial<SF.HopResponse> => ({
  status: 302,
  location,
});
const PUB = { "pay.example.com": ["93.184.216.34"] };
const fetchX = (t: SF.Transport, path = "/x") =>
  SF.safeFetch(new URL(`https://pay.example.com${path}`), t);

describe("safeFetch", () => {
  it("returns the final response of a public host", async () => {
    const t = fake(
      { "pay.example.com": ["93.184.216.34", "2606:2800:220:1::1"] },
      {
        "https://pay.example.com/x": {
          text: '{"ok":true}',
          contentType: "application/json",
        },
      },
    );
    await expect(fetchX(t)).resolves.toEqual({
      status: 200,
      text: '{"ok":true}',
      contentType: "application/json",
    });
  });

  it("rejects when any resolved address is private, before connecting", async () => {
    const t = fake({ "pay.example.com": ["93.184.216.34", "10.0.0.5"] });
    await expect(fetchX(t)).rejects.toThrow(SF.EgressPolicyError);
    expect(t.requested).toEqual([]);
  });

  it("rejects a host with no addresses", async () => {
    await expect(fetchX(fake({}))).rejects.toThrow(SF.EgressPolicyError);
  });

  it("rejects a redirect to a private target without connecting to it", async () => {
    const t = fake(
      { ...PUB, "169.254.169.254.nip.io": ["169.254.169.254"] },
      {
        "https://pay.example.com/x": redir(
          "https://169.254.169.254.nip.io/latest/meta-data/",
        ),
      },
    );
    await expect(fetchX(t)).rejects.toThrow(/non-public/);
    expect(t.requested).toEqual(["https://pay.example.com/x"]);
  });

  it("rejects a redirect that downgrades to http", async () => {
    await expect(
      fetchX(
        fake(PUB, {
          "https://pay.example.com/x": redir("http://pay.example.com/x"),
        }),
      ),
    ).rejects.toThrow(/not allowed/);
  });

  it("rejects a redirect chain longer than three hops", async () => {
    const t = fake(PUB, {
      "https://pay.example.com/1": redir("/2"),
      "https://pay.example.com/2": redir("/3"),
      "https://pay.example.com/3": redir("/4"),
      "https://pay.example.com/4": redir("/5"),
      "https://pay.example.com/5": { text: "never" },
    });
    await expect(fetchX(t, "/1")).rejects.toThrow(/Too many redirects/);
    expect(t.requested).toHaveLength(4);
  });
});

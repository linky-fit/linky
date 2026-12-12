import { describe, expect, it } from "vitest";
import { createMonetaRelay } from "./moneta";

const tok = `Bearer ${"t".repeat(20)}`;
const relayOver = () => {
  const calls: [string, Record<string, string>][] = [];
  const relay = createMonetaRelay(async (input, init) => {
    calls.push([
      String(input),
      Object.fromEntries(new Headers(init?.headers).entries()),
    ]);
    return new Response('{"accounts":[]}', {
      status: 200,
      headers: { "content-type": "application/json;charset=UTF-8" },
    });
  });
  const hdrs: Record<string, string> = {};
  let sent: [number, unknown] | null = null;
  const res = {
    setHeader: (k: string, v: string) => void (hdrs[k] = v),
    status: (s: number) => ({
      json: (b: Record<string, unknown>) => void (sent = [s, b]),
      send: (b: string) => void (sent = [s, b]),
    }),
  };
  return {
    calls,
    hdrs,
    sent: () => sent,
    run: (req: Parameters<typeof relay>[0]) => relay(req, res),
  };
};
describe("MONETA relay", () => {
  it("forwards valid history calls and rejects bad methods, paths, or tokens", async () => {
    const r = relayOver();
    await r.run({
      method: "GET",
      query: {
        path: "accounts/ab-12/transactions",
        fromDate: "2026-10-29T00:00:00+01:00",
        toDate: ["2026-10-30T09:00:00+01:00"],
        page: "0",
        size: "100",
        sort: "amount",
        "x-evil": "1",
      },
      headers: { authorization: tok, cookie: "session=1" },
    });
    expect(r.calls).toEqual([
      [
        "https://api.moneta.cz/api/v4/vip/aisp/my/accounts/ab-12/transactions?fromDate=2026-10-29T00%3A00%3A00%2B01%3A00&toDate=2026-10-30T09%3A00%3A00%2B01%3A00&page=0&size=100",
        { authorization: tok, accept: "application/json" },
      ],
    ]);
    expect(r.sent()).toEqual([200, '{"accounts":[]}']);
    expect(r.hdrs).toEqual({
      "Cache-Control": "no-store",
      "Content-Type": "application/json;charset=UTF-8",
    });
    const bad = relayOver();
    for (const [method, path, headers, status] of [
      ["POST", "accounts", { authorization: tok }, 405],
      ["GET", "", { authorization: tok }, 404],
      ["GET", "payments", { authorization: tok }, 404],
      ["GET", "accounts/x", { authorization: tok }, 404],
      ["GET", "accounts/../psd/pisp/my/payments", { authorization: tok }, 404],
      ["GET", "accounts/x/transactions/y", { authorization: tok }, 404],
      ["GET", "accounts", {}, 401],
      ["GET", "accounts", { authorization: "Basic abc" }, 401],
    ] as const) {
      await bad.run({ method, query: { path }, headers });
      expect(bad.sent()?.[0]).toBe(status);
    }
    expect(bad.calls).toEqual([]);
  });
});

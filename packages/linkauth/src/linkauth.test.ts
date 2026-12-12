import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import type { Event, Filter } from "nostr-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "./client/index.js";
import * as core from "./core.js";
import * as server from "./server/index.js";
import * as signer from "./signer/index.js";

const A = "https://shop.example";
const N = "n".repeat(43);
const CB = `${A}/login/done`;
const NOW = 1_700_000_000;
const RELAYS: [string, string] = ["wss://relay.one", "wss://relay.two"];
const tpl = core.authTemplate;
const T = tpl({ audience: A, nonce: N });
const key = generateSecretKey();
const pub = getPublicKey(key);
const dKey = generateSecretKey();
const dPub = getPublicKey(dKey);
const exp = { audience: A, nonce: N, now: NOW };
const err = (reason: string) => ({ ok: false, reason });
const raw = (ev: Event): core.LinkauthAssertion =>
  JSON.parse(JSON.stringify(ev));
const sign = (sk = key, t = T, at = NOW) =>
  raw(finalizeEvent({ ...t, created_at: at }, sk));
const baseDomain = {
  name: "Shop",
  icon: `${A}/icon.png`,
  pubkey: dPub,
  relays: ["wss://relay.shop.example"],
};
const doc = (o: Record<string, unknown> = {}) => ({
  version: 1,
  ...baseDomain,
  callbacks: [CB],
  ...o,
});
const mockFetch = (body: string | (() => Response | Promise<Response>)) => {
  const reqs: { url: string; init: RequestInit }[] = [];
  const fetch: core.LinkauthFetch = async (url, init) => (
    reqs.push({ url, init }),
    typeof body === "string" ? new Response(body) : body()
  );
  return { fetch, reqs };
};
const wrapAt = (a: core.LinkauthAssertion, at: number, tags?: string[][]) => {
  const k = generateSecretKey();
  const def = [
    ["p", dPub],
    ["x", core.nonceHash(N)],
    ["expiration", `${at + 600}`],
  ];
  const content = encrypt(JSON.stringify(a), getConversationKey(k, dPub));
  const ev = {
    kind: core.LINKAUTH_WRAP_KIND,
    created_at: at,
    tags: tags ?? def,
    content,
  };
  return finalizeEvent(ev, k);
};
const makePool = () => {
  const subs = new Set<{ p: string[]; fn: (e: Event) => void }>();
  const pool: client.LinkauthRelayPool & { open: () => number } = {
    open: () => subs.size,
    subscribeMany: (_r, f: Filter, p) => {
      const s = { p: f["#p"] ?? [], fn: p.onevent };
      subs.add(s);
      queueMicrotask(() => p.oneose?.());
      return { close: () => subs.delete(s) };
    },
    publish: (_r, e) => {
      const target = e.tags.find(([k]) => k === "p")?.[1];
      for (const s of subs)
        if (target && s.p.includes(target)) queueMicrotask(() => s.fn(e));
      return [Promise.resolve("ok")];
    },
  };
  return pool;
};
const pairSigner = (
  pool: ReturnType<typeof makePool>,
  uri: string,
  mod?: (t: core.LinkauthTemplate) => core.LinkauthTemplate,
  secret?: string,
) => {
  const u = new URL(uri);
  const cPub = u.hostname;
  const sKey = generateSecretKey();
  const ck = getConversationKey(sKey, cPub);
  const st = { reqs: 0 };
  const send = (m: object) => {
    const ev = {
      kind: 24133,
      created_at: core.nowSeconds(),
      tags: [["p", cPub]],
      content: encrypt(JSON.stringify(m), ck),
    };
    pool.publish([], finalizeEvent(ev, sKey));
  };
  const subF = { kinds: [24133], "#p": [getPublicKey(sKey)] };
  pool.subscribeMany([], subF, {
    onevent: (e) => {
      if (!core.hasValidSignature(e) || e.pubkey !== cPub) return;
      const r: { id: string; method: string; params: string[] } = JSON.parse(
        decrypt(e.content, ck),
      );
      if (r.method !== "sign_event") return;
      st.reqs += 1;
      const t: core.LinkauthTemplate & { created_at: number } = JSON.parse(
        r.params[0] ?? "",
      );
      const res = JSON.stringify(sign(key, mod ? mod(t) : t, t.created_at));
      send({ id: r.id, result: res });
    },
  });
  const ack = secret ?? u.searchParams.get("secret");
  send({ id: bytesToHex(sKey.slice(0, 8)), result: ack });
  return st;
};

describe("protocol & domain", () => {
  const parse = (o: Record<string, unknown>, origin = A) =>
    core.parseDomainDocument(doc(o), origin);
  const fetchDoc = (o: string, fetch: core.LinkauthFetch) =>
    core.fetchDomainDocument(o, { fetch });
  it("checks canonical templates, audiences and fresh nonces", () => {
    expect(core.readAuthTemplate(T)).toEqual({ audience: A, nonce: N });
    for (const b of [
      { ...T, content: "Log in" },
      { ...T, tags: [...T.tags].reverse() },
      { ...T, kind: 27235 },
      tpl({ audience: `${A}/path`, nonce: N }),
      tpl({ audience: A, nonce: "short" }),
    ])
      expect(core.readAuthTemplate(b)).toBeNull();
    expect(core.normalizeAudience("http://localhost.evil.example")).toBeNull();
    expect(core.normalizeAudience("javascript:alert(1)")).toBeNull();
    const n = core.createNonce();
    expect(core.isNonce(n) && /^[A-Za-z0-9_-]+$/.test(n)).toBe(true);
    expect(n).not.toBe(core.createNonce());
  });
  it("normalizes domain docs and allows localhost http/ws", () => {
    const callbacks = [`${A}/a`, `${A}/`];
    const got = parse({ name: "  Shop  ", callbacks });
    expect(got).toEqual({ ok: true, domain: { ...baseDomain, callbacks } });
    const l = "http://localhost:5173";
    const loc = {
      icon: `${l}/i`,
      relays: ["ws://localhost:7777"],
      callbacks: [`${l}/c`],
    };
    expect(parse(loc, l).ok).toBe(true);
  });
  it.each([
    ["bidi", { name: "Shop\u202Ekna" }, "bad-name"],
    ["cross-origin icon", { icon: "https://cdn.example/i.png" }, "bad-icon"],
    ["off-curve pubkey", { pubkey: "0".repeat(64) }, "bad-pubkey"],
    ["ws relay on https", { relays: ["ws://r.example"] }, "bad-relays"],
    ["cross-origin cb", { callbacks: ["https://e.co/cb"] }, "bad-callbacks"],
  ])("rejects domain doc with %s", (_l, o, problem) => {
    expect(parse(o)).toEqual({ ok: false, problem });
  });
  it("fetches safely, blocks bad origins and enforces 4096-byte cap", async () => {
    const ok = mockFetch(JSON.stringify(doc()));
    const res = await fetchDoc(`${A}/p`, ok.fetch);
    expect(res).toMatchObject({
      ok: true,
      domain: { name: "Shop", pubkey: dPub },
    });
    const req = ok.reqs[0];
    expect(req?.url).toBe(`${A}/.well-known/linkauth.json`);
    expect(req?.init).toMatchObject({
      method: "GET",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    expect(req?.init.signal).toBeInstanceOf(AbortSignal);
    const idle = mockFetch("{}");
    for (const o of [
      "http://shop.example",
      "javascript:alert(1)",
      "https://a:b@shop.example",
      "nope",
    ])
      expect(await fetchDoc(o, idle.fetch)).toEqual(err("invalid-origin"));
    expect(idle.reqs).toHaveLength(0);
    const big = mockFetch(JSON.stringify(doc({ name: "x".repeat(5000) })));
    const hdr = { headers: { "content-length": "99999" } };
    const decl = mockFetch(() => new Response("{}", hdr));
    expect(await fetchDoc(A, big.fetch)).toEqual(err("too-large"));
    expect(await fetchDoc(A, decl.fetch)).toEqual(err("too-large"));
  });
});
describe("wrap, verify & receive", () => {
  const verify = (x: unknown, o: Partial<server.VerifyExpectation> = {}) =>
    server.verifyLinkauth(x, { ...exp, ...o });
  it("wraps/unwraps for addressed key and rejects tampered wraps", () => {
    const a = sign();
    const w = core.wrapAssertion(a, dPub);
    const tags = [
      ["p", dPub],
      ["x", core.nonceHash(N)],
      ["expiration", `${w.created_at + 600}`],
    ];
    expect([w.kind, w.tags]).toEqual([core.LINKAUTH_WRAP_KIND, tags]);
    expect(core.nonceHash(N)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(w.tags)).not.toContain(N);
    expect(w.pubkey !== a.pubkey && w.pubkey !== dPub).toBe(true);
    expect(core.hasValidSignature(w)).toBe(true);
    expect(Math.abs(w.created_at - core.nowSeconds())).toBeLessThan(5);
    expect(w.content).not.toContain(a.id);
    expect(core.unwrapAssertion(w, dKey)).toEqual(a);
    expect(core.unwrapAssertion(w, generateSecretKey())).toBeNull();
    const wrongX = [
      ["p", dPub],
      ["x", core.nonceHash("m".repeat(43))],
    ];
    for (const b of [
      { ...w, kind: 1 },
      { ...w, sig: "0".repeat(128) },
      { ...w, content: "garbage" },
      wrapAt(a, 1, [["p", dPub]]),
      wrapAt(a, 1, wrongX),
    ])
      expect(core.unwrapAssertion(b, dKey)).toBeNull();
    const note = sign(key, { kind: 1, tags: [], content: "hi" });
    expect(() => core.wrapAssertion(note, dPub)).toThrow(TypeError);
    expect(() => core.wrapAssertion({ ...a, sig: "x" }, dPub)).toThrow(
      TypeError,
    );
  });
  it("verifies valid logins, JSON text, pathful audience, nonce and age", () => {
    const ok = { ok: true, pubkey: pub, createdAt: NOW };
    expect(verify(sign())).toEqual(ok);
    const jOk = verify(JSON.stringify(sign()), { audience: `${A}/x?1` });
    expect(jOk.ok).toBe(true);
    const wrongN = verify(sign(), { nonce: "m".repeat(43) });
    expect(wrongN).toEqual(err("wrong-nonce"));
    const cases: [number, Partial<server.VerifyExpectation>, unknown][] = [
      [NOW - 300, {}, { ...ok, createdAt: NOW - 300 }],
      [NOW - 301, {}, err("expired")],
      [NOW - 301, { maxAgeSeconds: 600 }, { ...ok, createdAt: NOW - 301 }],
      [NOW + 60, {}, { ...ok, createdAt: NOW + 60 }],
      [NOW + 61, {}, err("from-future")],
    ];
    for (const [at, o, want] of cases)
      expect(verify(sign(key, T, at), o)).toEqual(want);
  });
  const nip98 = raw(
    finalizeEvent(
      { kind: 27235, created_at: NOW, tags: [["u", A]], content: "" },
      key,
    ),
  );
  const s = (t: core.LinkauthTemplate) => sign(key, t);
  it.each([
    ["not JSON", "{nope", "malformed"],
    ["missing sig", { ...sign(), sig: undefined }, "malformed"],
    ["forged sig", { ...sign(), sig: "0".repeat(128) }, "bad-signature"],
    ["NIP-98", nip98, "wrong-kind"],
    ["altered content", s({ ...T, content: "X" }), "wrong-template"],
    ["pathful aud", s(tpl({ audience: `${A}/x`, nonce: N })), "wrong-template"],
    [
      "other aud",
      s(tpl({ audience: "https://e.co", nonce: N })),
      "wrong-audience",
    ],
  ])("verifyLinkauth rejects %s", (_l, input, reason) => {
    expect(verify(input)).toEqual(err(reason));
  });
  it("receiveLinkauth reports expired and prefers valid over expired", async () => {
    const events: Event[] = [
      wrapAt(sign(generateSecretKey(), T, NOW - 1000), NOW),
    ];
    const opts = {
      secretKey: dKey,
      relays: baseDomain.relays,
      audience: A,
      nonce: N,
      now: NOW,
      pool: { querySync: () => Promise.resolve(events) },
    };
    expect(await server.receiveLinkauth(opts)).toEqual(err("expired"));
    events.push(wrapAt(sign(), NOW));
    const got = await server.receiveLinkauth(opts);
    expect(got).toEqual({ ok: true, pubkey: pub, createdAt: NOW });
  });
});
describe("signer links & NIP-46", () => {
  const link = (p: Record<string, string>) =>
    `https://app.linky.fit/#linkauth?${new URLSearchParams(p)}`;
  const resolve = (q: Record<string, string>, fetch: core.LinkauthFetch) =>
    signer.resolveLinkauthLink(link(q), { fetch });
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("parses, resolves, fails closed and round-trips callbacks", async () => {
    const base = link({ o: A, n: N, cb: CB });
    expect(signer.parseLinkauthLink(`${base}&o=https%3A%2F%2Fe.co`)).toBeNull();
    const dupCb = `${base}&cb=https%3A%2F%2Fe.co`;
    expect(signer.parseLinkauthLink(dupCb)).toBeNull();
    const ok = mockFetch(JSON.stringify(doc()));
    const delivery = { kind: "nostr", pubkey: dPub, relays: baseDomain.relays };
    const login = {
      audience: A,
      nonce: N,
      template: T,
      domain: baseDomain,
      delivery,
    };
    const rOk = await resolve({ o: A, n: N }, ok.fetch);
    expect(rOk).toEqual({ ok: true, login });
    const badCb = await resolve({ o: A, n: N, cb: `${A}/x` }, ok.fetch);
    expect(badCb).toEqual(err("callback-not-listed"));
    const down = mockFetch(() => Promise.reject(new Error("offline")));
    const badDoc = mockFetch(
      JSON.stringify(doc({ callbacks: ["https://e.co/c"] })),
    );
    const unv = (detail: string) => ({ ...err("unverified-domain"), detail });
    const rDown = await resolve({ o: A, n: N }, down.fetch);
    expect(rDown).toEqual(unv("unreachable"));
    const rBad = await resolve({ o: A, n: N, cb: CB }, badDoc.fetch);
    expect(rBad).toEqual(unv("invalid-document:bad-callbacks"));
    const a = sign();
    const cbUrl = signer.buildCallbackUrl(CB, a);
    const u = new URL(cbUrl);
    expect(u.origin + u.pathname).toBe(CB);
    expect(u.hash.startsWith("#linkauth=")).toBe(true);
    expect(client.readCallback(cbUrl)).toEqual({ assertion: a });
    expect(core.decodeAssertion(u.hash.slice(10))).toEqual(a);
  });
  const start = (o: Partial<client.Nip46LoginOptions> = {}) => {
    const pool = makePool();
    const base = { audience: A, nonce: N, name: "Shop", relays: RELAYS, pool };
    return { pool, login: client.connectNip46({ ...base, ...o }) };
  };
  const failCode = async <T>(p: Promise<T>) => {
    const e = await p.then(
      () => null,
      (r: unknown) => r,
    );
    expect(e).toBeInstanceOf(client.LinkauthError);
    return e instanceof client.LinkauthError ? e.code : null;
  };
  it("pairs, signs and validates NIP-46 assertions", async () => {
    const { pool, login } = start({ image: `${A}/logo.png` });
    const s = pairSigner(pool, login.uri);
    const a = await login.assertion;
    const v = server.verifyLinkauth(a, { audience: A, nonce: N });
    expect(v).toEqual({ ok: true, pubkey: pub, createdAt: a.created_at });
    expect([s.reqs, pool.open()]).toEqual([1, 1]);
    const u = new URL(login.uri);
    expect(u.protocol).toBe("nostrconnect:");
    const q = Object.fromEntries(u.searchParams);
    expect(q).toMatchObject({
      perms: "sign_event:24139",
      url: A,
      name: "Shop",
      image: `${A}/logo.png`,
    });
    expect(u.searchParams.getAll("relay")).toEqual(RELAYS);
    expect(u.searchParams.get("secret")).toMatch(/^[0-9a-f]{32}$/);
  });
  const extraTag = (t: core.LinkauthTemplate) => ({
    ...t,
    tags: [...t.tags, ["u", `${A}/w`]],
  });
  it.each([
    ["another nonce", () => tpl({ audience: A, nonce: "m".repeat(43) })],
    ["another audience", () => tpl({ audience: "https://e.co", nonce: N })],
    ["extra tag", extraTag],
  ])("rejects NIP-46 signer returning %s", async (_n, mod) => {
    const { pool, login } = start();
    pairSigner(pool, login.uri, mod);
    expect(await failCode(login.assertion)).toBe("refused");
    expect(pool.open()).toBe(1);
  });
  it("ignores wrong secret and times out", async () => {
    const { pool, login } = start();
    const s = pairSigner(pool, login.uri, undefined, "f".repeat(32));
    const code = failCode(login.assertion);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(await code).toBe("timeout");
    expect(s.reqs).toBe(0);
  });
});

import * as T from "bun:test";
import { Database } from "bun:sqlite";
import * as linkstr from "@linky-fit/linkstr";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "undici/index.js";
import * as webpush from "web-push";
import { signPlainEvent } from "../../../packages/linkstr/src/internal/plainEvent";
import * as del from "./delivery";
import * as http from "./http";
import * as st from "./storage";

const { expect, it, spyOn } = T;
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const rej = (p: Promise<void>, m?: string) => expect(p).rejects.toThrow(m);
const thr = (fn: () => unknown, cls: new (...a: never[]) => Error) =>
  expect(fn).toThrow(cls);
const sk = linkstr.NostrSecretKey.make(new Uint8Array(32).fill(1));
const pk = linkstr.derivePubkey(sk);
const [pkA, pkB] = ["a".repeat(64), "b".repeat(64)];
const [nowMs, nowSec] = [1_000_000, 1000];
const expoTok = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
const inboxData: del.PushNotificationData = {
  type: "nostr_inbox",
  outerEventId: "e".repeat(64),
  recipientPubkey: pkA,
  recipientNpub: "npub1test",
  createdAt: 1_700_000_000,
};
const vapid = webpush.generateVAPIDKeys();
const webSub = (endpoint: string) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: `p-${endpoint}`, auth: `a-${endpoint}` },
});
const ticket = (data: unknown) => new Response(JSON.stringify({ data }));
const cleanup: (() => void)[] = [];
T.afterEach(() => cleanup.splice(0).forEach((fn) => fn()));

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "linky-push-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const openDb = (path = join(tempDir(), "push.sqlite")) => {
  const s = st.createStorage(path);
  cleanup.push(() => s.close());
  return { s, path };
};
const readStats = (p: string) => {
  const db = new Database(p, { readonly: true });
  try {
    const q = "SELECT name,value FROM push_stats";
    const rows = db.query<{ name: string; value: number }, []>(q).all();
    return Object.fromEntries(rows.map((r) => [r.name, r.value]));
  } finally {
    db.close();
  }
};
const baseEnv = {
  PUSH_VAPID_SUBJECT: "mailto:t@e.com",
  PUSH_VAPID_PUBLIC_KEY: vapid.publicKey,
  PUSH_VAPID_PRIVATE_KEY: vapid.privateKey,
};

function serve(extra: Record<string, string> = {}) {
  const cfg = http.loadConfig({ ...baseEnv, ...extra });
  const storage = st.createStorage(":memory:");
  const fetchFn = http.createHttpHandler(
    cfg,
    storage,
    http.createRateLimiter(),
    false,
  );
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: fetchFn });
  cleanup.push(() => (srv.stop(true), storage.close()));
  const post = (p: string, b: unknown, fwd = "") =>
    fetch(new URL(p, srv.url), {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": fwd },
      body: JSON.stringify(b),
    });
  const code = async (p: string, b: unknown, fwd = "") =>
    (await post(p, b, fwd)).status;
  const proof = (action: st.ProofAction) => {
    const t = Date.now();
    const challenge = storage.createChallenge(pk, action, t + 60_000, t);
    const now = linkstr.UnixSeconds.make(Math.floor(t / 1000));
    const event = linkstr.makePushOwnershipProof(
      { action, challenge },
      sk,
      now,
    );
    return { pubkey: pk, event };
  };
  return { storage, post, code, proof };
}

it("verifies linkstr proofs and rejects bad action, pubkey tag, and sig", () => {
  const tSec = linkstr.UnixSeconds.make(1_754_000_000);
  const tMs = tSec * 1000;
  const mkEv = (action: st.ProofAction) =>
    linkstr.makePushOwnershipProof({ action, challenge: "c1" }, sk, tSec);
  const run = (action: st.ProofAction, event: unknown) => {
    const ch = {
      nonce: "c1",
      pubkey: pk,
      action,
      expiresAt: tMs + 60_000,
      usedAt: null,
    };
    const load = (n: string) => (n === "c1" ? ch : null);
    return http.verifyOwnership(
      60,
      load,
      "subscribe",
      [pk],
      [{ pubkey: pk, event }],
      tMs,
    );
  };
  const ev = mkEv("subscribe");
  eq(run("subscribe", ev), ["c1"]);
  thr(() => run("unsubscribe", mkEv("unsubscribe")), http.RequestError);
  const errOf = (event: unknown) => {
    try {
      run("subscribe", event);
    } catch (e) {
      if (e instanceof http.RequestError) return [e.status, e.code, e.message];
    }
    throw new Error("Expected RequestError");
  };
  const sk2 = linkstr.NostrSecretKey.make(new Uint8Array(32).fill(2));
  const other = linkstr.derivePubkey(sk2);
  const tags = ev.tags.map((t) => (t[0] === "pubkey" ? ["pubkey", other] : t));
  const badPk = signPlainEvent({ ...ev, tags }, tSec, sk);
  const c401 = (m: string) => [401, "invalid_proof", m];
  eq(errOf(badPk), c401("Proof pubkey tag does not match event pubkey"));
  eq(
    errOf({ ...ev, sig: "00".repeat(64) }),
    c401("Proof signature is invalid"),
  );
});

it("rate-limits peer vs trusted proxy hops and redacts challenge logs", async () => {
  const ch = (s: ReturnType<typeof serve>, fwd = "") =>
    s.code("/auth/challenge", { pubkey: pk }, fwd);
  const s1 = serve({ PUSH_RATE_LIMIT_AUTH_MAX: "1" });
  eq([await ch(s1, "1.1.1.1"), await ch(s1, "8.8.8.8")], [200, 429]);
  const s2 = serve({
    PUSH_RATE_LIMIT_AUTH_MAX: "1",
    PUSH_TRUSTED_PROXY_IPS: "127.0.0.1",
  });
  const r2 = [
    await ch(s2, "1.1.1.1, 8.8.8.8"),
    await ch(s2, "9.9.9.9, 8.8.8.8"),
    await ch(s2, "1.1.1.1"),
  ];
  eq(r2, [200, 429, 200]);
  const proxies = ["127.0.0.1", "127.0.0.2"];
  eq(http.clientIp("127.0.0.1", "invalid, 127.0.0.2", proxies), "127.0.0.1");
  const s3 = serve();
  const log = spyOn(console, "info").mockImplementation(() => {});
  try {
    eq(await ch(s3), 200);
    eq(log.mock.calls, [["[push] challenge issued action=subscribe"]]);
  } finally {
    log.mockRestore();
  }
});

it("validates web endpoints and Expo/Android native subscriptions", async () => {
  const { storage, post, code, proof } = serve();
  const epOk = "https://fcm.googleapis.com/fcm/send/test";
  const req = (
    extra: Record<string, unknown>,
    act: st.ProofAction = "subscribe",
  ) => ({
    recipientPubkeys: [pk],
    proofs: [proof(act)],
    ...extra,
  });
  const subWeb = (ep: string) =>
    code("/subscribe", req({ subscription: webSub(ep) }));
  const badEps =
    "http://fcm.googleapis.com/t https://127.0.0.1/t https://[::1]/t https://u:p@fcm.googleapis.com/t https://fcm.googleapis.com:8443/t https://metadata.internal/t";
  for (const ep of badEps.split(" ")) eq(await subWeb(ep), 400);
  eq(storage.webSubs(pk), []);
  eq(await subWeb(epOk), 200);
  eq(storage.webSubs(pk)[0]?.endpoint, epOk);
  const sub = (device: unknown) => code("/native/subscribe", req({ device }));
  const badToks = [
    "fcm-token",
    "ExponentPushToken[]",
    "ExponentPushToken[abc",
    "ExponentPushToken[a b]",
    `ExponentPushToken[${"a".repeat(4096)}]`,
  ];
  for (const token of badToks) eq(await sub({ platform: "expo", token }), 400);
  eq(await sub({ platform: "ios", token: "x" }), 400);
  const devA = { platform: "android", token: "fcm" };
  const android = await post("/native/subscribe", req({ device: devA }));
  eq(android.status, 503);
  expect(await android.json()).toMatchObject({
    error: "native_push_unavailable",
  });
  const [tok1, tok2] = ["ExponentPushToken[abc]", "ExpoPushToken[def]"];
  eq(await sub({ platform: "expo", token: tok1, dataOnly: "yes" }), 400);
  eq(await sub({ platform: "expo", token: tok1 }), 200);
  eq(await sub({ platform: "expo", token: tok2, dataOnly: true }), 200);
  const ns = () => storage.nativeSubs(pk);
  const rows = ns().map((x) => [x.platform, x.token, x.dataOnly]);
  eq(rows, [
    ["expo", tok1, false],
    ["expo", tok2, true],
  ]);
  const uBody = req({ token: tok1 }, "unsubscribe");
  eq(await code("/native/unsubscribe", uBody), 200);
  eq(
    ns().map((x) => x.token),
    [tok2],
  );
});

it("storage enforces limits, challenges, and reminders", () => {
  const { s } = openDb();
  const eps = (p: string) => s.webSubs(p).map((x) => x.endpoint);
  const reg = (
    ep: string,
    pks = [pkA],
    ns: string[] = [],
    o: st.RegOpts = { nowMs },
  ) => s.registerWeb(webSub(ep), pks, ns, o);
  const rem = (secs: number[], ns: string[] = [], max = 32) =>
    s.replaceReminders(pkA, secs, ns, max, nowMs);
  const [lim, conf] = [st.StorageLimitError, st.StorageConflictError];
  const lim1 = { maxSubs: 1, nowMs };
  reg("https://push/a", [pkA], [], lim1);
  thr(() => reg("https://push/b", [pkA], [], lim1), lim);
  eq(eps(pkA), ["https://push/a"]);
  expect(() => reg("https://push/a", [pkA], [], lim1)).not.toThrow();
  thr(
    () => reg("https://push/c", [pkA, pkB], [], { maxPubkeys: 1, nowMs }),
    lim,
  );
  const n1 = s.createChallenge(pkA, "subscribe", nowMs + 1000, nowMs);
  const ch1 = {
    nonce: n1,
    pubkey: pkA,
    action: "subscribe",
    expiresAt: nowMs + 1000,
    usedAt: null,
  };
  eq(s.getChallenge(n1), ch1);
  reg("https://push/a", [pkA], [n1]);
  eq(s.getChallenge(n1)?.usedAt, nowMs);
  thr(() => reg("https://push/b", [pkA], [n1]), conf);
  eq(eps(pkA), ["https://push/a"]);
  const n2 = s.createChallenge(pkA, "unsubscribe", nowMs + 1000, nowMs);
  thr(() => reg("https://push/a", [pkA], [n2], { nowMs: nowMs + 1000 }), conf);
  s.pruneChallenges(nowMs + 1000);
  eq(s.getChallenge(n2), null);
  thr(() => rem([nowSec + 1, nowSec + 2, nowSec + 3], [], 2), lim);
  const n3 = s.createChallenge(pkA, "subscribe", nowMs + 60_000, nowMs);
  rem([nowSec + 1], [n3]);
  thr(() => rem([], [n3]), conf);
  rem([nowSec + 10, nowSec + 100, nowSec + 5000]);
  eq(s.takeDueReminders(nowSec + 5, nowSec - 3600), []);
  eq(s.takeDueReminders(nowSec + 100, nowSec - 3600), [
    { pubkey: pkA, notifyAtSec: nowSec + 10 },
    { pubkey: pkA, notifyAtSec: nowSec + 100 },
  ]);
  eq(s.takeDueReminders(nowSec + 100, nowSec - 3600), []);
  eq(s.takeDueReminders(nowSec + 20_000, nowSec + 16_400), []);
  eq(s.takeDueReminders(nowSec + 999_999, 0), []);
});

it("migrates legacy android-only native_subscriptions with cascades intact", () => {
  const p = join(tempDir(), "push.sqlite");
  const leg = new Database(p, { create: true });
  leg.exec(`CREATE TABLE native_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, installation_id TEXT, platform TEXT NOT NULL CHECK (platform IN ('android')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE native_subscription_pubkeys (subscription_id INTEGER NOT NULL, pubkey TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (subscription_id, pubkey), FOREIGN KEY (subscription_id) REFERENCES native_subscriptions(id) ON DELETE CASCADE);
    CREATE UNIQUE INDEX idx_native_subscriptions_installation_id ON native_subscriptions (installation_id) WHERE installation_id IS NOT NULL;
    INSERT INTO native_subscriptions VALUES (7,'token-legacy','install-legacy','android',1,2);
    INSERT INTO native_subscription_pubkeys VALUES (7,'${pkA}',1);`);
  leg.close();
  st.createStorage(p).close();
  st.createStorage(p).close();
  const { s } = openDb(p);
  const toks = (k: string) => s.nativeSubs(k).map((x) => x.token);
  const old = {
    id: 7,
    platform: "android",
    token: "token-legacy",
    dataOnly: false,
  };
  eq(s.nativeSubs(pkA), [old]);
  const regN = (
    platform: st.NativePlatform,
    token: string,
    pks: string[],
    o: st.RegOpts,
  ) => s.registerNative({ platform, token, dataOnly: false }, pks, [], o);
  regN("expo", "ExponentPushToken[abc]", [pkB], { nowMs });
  eq(toks(pkB), ["ExponentPushToken[abc]"]);
  regN("android", "token-renewed", [pkA], {
    installationId: "install-legacy",
    nowMs,
  });
  eq(toks(pkA), ["token-renewed"]);
  s.removeSub("native", 7);
  eq(toks(pkA), []);
  const db = new Database(p, { readonly: true });
  const idxQ =
    "SELECT name FROM sqlite_master WHERE name='idx_native_subscriptions_installation_id'";
  expect(db.query(idxQ).all()).toHaveLength(1);
  const subRows = db
    .query("SELECT subscription_id FROM native_subscription_pubkeys")
    .all();
  eq(subRows, [{ subscription_id: 8 }]);
  db.close();
});

it("delivers Expo inbox/dataOnly/reminder pushes and handles errors", async () => {
  const setupExpo = (dataOnly: boolean) => {
    const { s: storage, path } = openDb();
    const svc = del.createPushDelivery(http.loadConfig(baseEnv), storage);
    const dev: st.NativePushSub = {
      platform: "expo",
      token: expoTok,
      dataOnly,
    };
    storage.registerNative(dev, [pkA], []);
    const sub = storage.nativeSubs(pkA)[0];
    if (!sub) throw new Error("expo sub missing");
    const spy = spyOn(globalThis, "fetch");
    spy.mockClear();
    cleanup.push(() => spy.mockRestore());
    const send = (d: del.PushNotificationData = inboxData) =>
      svc.deliverNative(sub, d);
    return { send, sub, path, storage, spy };
  };
  const reqOf = (call: Parameters<typeof fetch> | undefined) => {
    if (!call) throw new Error("fetch not called");
    const body: unknown = JSON.parse(String(call[1]?.body));
    return { url: call[0], headers: new Headers(call[1]?.headers), body };
  };
  const ok = () => ticket({ status: "ok", id: "t" });
  const errTkt = (error: string) =>
    ticket({ status: "error", details: { error } });
  const base = {
    to: expoTok,
    priority: "high",
    ttl: 86_400,
    data: { ...inboxData, route: "#contacts" },
  };
  const a = setupExpo(false);
  a.spy
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(errTkt("MessageRateExceeded"))
    .mockResolvedValueOnce(errTkt(expoTok))
    .mockResolvedValueOnce(new Response("busy", { status: 503 }))
    .mockRejectedValueOnce(new Error("timed out"))
    .mockResolvedValueOnce(errTkt("DeviceNotRegistered"));
  await a.send();
  const sent = reqOf(a.spy.mock.calls[0]);
  const expoUrl = "https://exp.host/--/api/v2/push/send";
  eq([sent.url, sent.headers.get("authorization")], [expoUrl, null]);
  eq(sent.body, {
    ...base,
    title: "Linky - npub1test",
    body: "Nová aktivita v Linky",
    sound: "default",
    channelId: "linky_messages",
    mutableContent: true,
  });
  const errs = "MessageRateExceeded,ticket_error,http_503,timed out".split(",");
  for (const r of errs) await rej(a.send(), r);
  eq(
    [a.storage.nativeSubs(pkA).length, readStats(a.path)],
    [1, { sent: 1, failed: 4 }],
  );
  await rej(a.send(), "DeviceNotRegistered");
  eq(
    [a.storage.nativeSubs(pkA), readStats(a.path)],
    [[], { sent: 1, failed: 5 }],
  );
  const b = setupExpo(true);
  eq(b.sub.dataOnly, true);
  b.spy.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  await b.send();
  eq(reqOf(b.spy.mock.calls[0]).body, base);
  await b.send({
    type: "recurring_reminder",
    recipientPubkey: pkA,
    recipientNpub: "npub1test",
    notifyAtSec: 1_700_000_060,
  });
  const remBody = reqOf(b.spy.mock.calls[1]).body;
  expect(remBody).toMatchObject({
    title: "Linky - npub1test",
    mutableContent: true,
  });
});

it("enforces egress SSRF policy and pinned HTTPS transport limits", async () => {
  const tlsDir = tempDir();
  const [cPath, kPath] = [join(tlsDir, "c"), join(tlsDir, "k")];
  const cmd = `openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=push.example.test -addext subjectAltName=DNS:push.example.test -keyout ${kPath} -out ${cPath}`;
  const res = Bun.spawnSync(cmd.split(" "));
  if (res.exitCode !== 0) throw new Error(res.stderr.toString());
  const [cert, key] = [readFileSync(cPath), readFileSync(kPath)];
  const details: webpush.RequestDetails = {
    endpoint: "https://push.example.test/send",
    method: "POST",
    headers: { TTL: "60", "Content-Type": "application/octet-stream" },
    body: Buffer.from("encrypted"),
  };
  const priv =
    "127.0.0.1 10.0.0.1 169.254.169.254 100.64.0.1 ::1 ::ffff:127.0.0.1 64:ff9b::7f00:1 2002:7f00:1:: 2001::1 fe80::1 fc00::1";
  for (const ip of priv.split(" ")) eq(del.isPublicAddress(ip), false);
  eq(del.isPublicAddress("8.8.8.8"), true);
  const fcmEp = del.parsePushEndpoint(
    "https://fcm.googleapis.com/fcm/send/token",
  );
  eq(fcmEp.protocol, "https:");
  const sent: string[] = [];
  const pub = { address: "8.8.8.8", family: 4 };
  let answers = [pub];
  let lookups = 0;
  const net = {
    lookup: async () => ((lookups += 1), answers),
    post: async (_u: URL, a: { address: string; family: number }[]) =>
      void sent.push(...a.map((x) => x.address)),
  };
  const sendW = () => del.sendWebPushRequest(details, net);
  await sendW();
  answers = [pub, { address: "127.0.0.1", family: 4 }];
  await rej(sendW(), "non-public");
  answers = [];
  await rej(sendW(), "non-public");
  eq([lookups, sent], [3, ["8.8.8.8"]]);
  const seen: string[] = [];
  const hosts: string[] = [];
  const srv = createServer({ cert, key }, (req, res) => {
    seen.push(req.url ?? "");
    hosts.push(req.headers.host ?? "");
    req.resume();
    if (req.url === "/redirect") res.writeHead(307, { location: "/no" }).end();
    else if (req.url === "/large") {
      res.writeHead(400).write(Buffer.alloc(del.MAX_PUSH_RESPONSE_BYTES));
      res.end(Buffer.alloc(1));
    } else if (req.url === "/gone") res.writeHead(410).end("expired");
    else res.writeHead(201).end("accepted");
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const addr = srv.address();
  if (!addr || typeof addr === "string") throw new Error("Missing address");
  const mk = (lookup: LookupFunction) =>
    new Agent({ connect: { lookup, ca: cert } });
  const pin = [{ address: "127.0.0.1", family: 4 }];
  const post = (u: URL) =>
    del.postPushRequest(u, pin, details, AbortSignal.timeout(2000), mk);
  try {
    const url = new URL(`https://push.example.test:${addr.port}/send`);
    await post(url);
    eq([hosts, seen], [[url.host], ["/send"]]);
    const wrong = new URL(url);
    wrong.hostname = "wrong.example.test";
    await rej(post(wrong));
    eq(seen, ["/send"]);
    url.pathname = "/redirect";
    await expect(post(url)).rejects.toMatchObject({ statusCode: 307 });
    eq(seen, ["/send", "/redirect"]);
    url.pathname = "/gone";
    await expect(post(url)).rejects.toMatchObject({
      statusCode: 410,
      body: "expired",
    });
    url.pathname = "/large";
    await rej(post(url), "size limit");
  } finally {
    srv.closeAllConnections();
  }
});

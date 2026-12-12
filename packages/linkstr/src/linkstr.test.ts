import { createECDH } from "node:crypto";
import { Amount, getEncodedToken } from "@cashu/cashu-ts";
import {
  authTemplate,
  createNonce,
  LINKAUTH_PERMISSION,
} from "@linky-fit/linkauth";
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Schema as S,
  Scope,
  Stream,
} from "effect";
import * as NT from "nostr-tools";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { createWrap, wrapEvent } from "nostr-tools/nip59";
import { vi } from "vitest";
import * as L from "./index";
import * as Del from "./internal/delivery";
import * as I from "./internal/plainEvent";
import * as SECP from "./internal/secp256k1";
import * as T from "./testing";

const [alice, bob, carol] = [
  T.makeIdentity(),
  T.makeIdentity(),
  T.makeIdentity(),
];
const [aPk, bPk, cPk] = [alice.pubkey, bob.pubkey, carol.pubkey];
const rA = L.RelayUrl.make("wss://relay-a.test");
const rB = L.RelayUrl.make("wss://relay-b.test");
const U = L.UnixSeconds.make;
const now = U(1_754_000_000);
const nowSec = () => Math.floor(Date.now() / 1000);
const cid = L.ClientId.make("client-1");
const rootId = L.RumorId.make("ab".repeat(32));
const replyId = L.RumorId.make("cd".repeat(32));
const targetId = L.RumorId.make("ef".repeat(32));
const sk1 = L.NostrSecretKey.make(new Uint8Array(32).fill(1));
const pk1 = L.Pubkey.make(NT.getPublicKey(sk1));
const base = { to: bPk, clientId: cid, sentAt: now };
const wire = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const ok = Result.getOrThrow;
const is = (a: unknown, b: unknown) => expect(a).toBe(b);
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const has = (a: unknown, b: object) => expect(a).toMatchObject(b);
const fail = (a: unknown, r: string) => eq(a, Result.fail(r));
const drop = (a: unknown, r: string) => has(a, { reason: r });
const tagStr = (ts: ReadonlyArray<ReadonlyArray<string>>) =>
  ts.map((t) => t.join("|")).join(";");
const v3 = (val: unknown) =>
  `cashuA${Buffer.from(JSON.stringify(val)).toString("base64url")}`;
const token = v3({
  token: [{ mint: "https://mint.test", proofs: [{ amount: 8, secret: "s" }] }],
  unit: "sat",
});
const image = new L.PrivateImage({
  url: "https://blossom.test/image",
  fileType: "image/jpeg",
  encryptionAlgorithm: "aes-gcm",
  key: "01".repeat(32),
  nonce: "02".repeat(12),
  encryptedSha256: "03".repeat(32),
  originalSha256: "04".repeat(32),
  encryptedSize: 1234,
  width: 640,
  height: 480,
  storageEncoding: "base64",
});
const okPub = (rs: ReadonlyArray<L.RelayUrl>) =>
  rs.map(
    (r) => new L.RelayPublishResult({ relay: r, accepted: true, detail: null }),
  );
const lbl = (e: { _tag: string }) =>
  "name" in e ? `${e._tag}:${String(e.name)}` : e._tag;
const mkEv = (
  k: number,
  tags: string[][],
  content = "",
  at: number = now,
  id = alice,
) => NT.finalizeEvent({ kind: k, tags, content, created_at: at }, id.secretKey);
const wrapFrom = (at: number, content = "hello"): NT.Event => {
  const r = {
    pubkey: aPk,
    created_at: at,
    kind: 14,
    tags: [["p", bPk]],
    content,
  };
  return JSON.parse(JSON.stringify(wrapEvent(r, alice.secretKey, bPk)));
};
interface RunOpts {
  id?: L.LinkstrIdentityService;
  relays?: ReadonlyArray<L.RelayUrl>;
  outboxStore?: Layer.Layer<L.OutboxStore> | undefined;
  cursorStore?: Layer.Layer<L.InboxCursorStore> | undefined;
  handledStore?: Layer.Layer<L.HandledWrapStore> | undefined;
  inspect?: boolean;
}
const runExit = <A, E>(
  tr: Layer.Layer<L.NostrTransport>,
  prog: Effect.Effect<A, E, L.LinkstrServices | L.Inspector | Scope.Scope>,
  o?: RunOpts,
) => {
  const rs = o?.relays ?? [rA];
  const transport = o?.inspect
    ? L.inspectTransport(L.observeTransport(tr))
    : tr;
  const layer = L.linkstrServices({
    secretKey: (o?.id ?? alice).secretKey,
    readRelays: rs,
    writeRelays: rs,
    transport,
    outboxStore: o?.outboxStore,
    inboxCursorStore: o?.cursorStore,
    handledWrapStore: o?.handledStore,
  }).pipe(
    Layer.provideMerge(L.Inspector.live),
    Layer.provideMerge(L.RelayHealth.live),
  );
  return Effect.runPromiseExit(Effect.scoped(Effect.provide(prog, layer)));
};
const runOk = async <A, E>(
  tr: Layer.Layer<L.NostrTransport>,
  prog: Effect.Effect<A, E, L.LinkstrServices | L.Inspector | Scope.Scope>,
  o?: RunOpts,
): Promise<A> => {
  const ex = await runExit(tr, prog, o);
  assert(Exit.isSuccess(ex));
  return ex.value;
};
const call = <I extends L.LinkstrServices, Sv, A, E>(
  tr: Layer.Layer<L.NostrTransport>,
  tag: Context.Service<I, Sv>,
  fn: (s: Sv) => Effect.Effect<A, E>,
  o?: RunOpts,
) => runOk(tr, Effect.flatMap(tag, fn), o);
const sendW = async <I extends L.LinkstrServices, Sv, A, E>(
  tag: Context.Service<I, Sv>,
  fn: (s: Sv) => Effect.Effect<A, E>,
  from = alice,
  to = bob,
) => {
  const pub: Array<I.SignedWrapEvent> = [];
  await call(T.stubWrapTransport(pub), tag, fn, { id: from });
  const toW = pub.find((w) => T.recipientOf(w) === to.pubkey)!;
  const selfW = pub.find((w) => T.recipientOf(w) === from.pubkey);
  return {
    pub,
    toW,
    rumor: ok(Del.unwrapToRumor(toW, to.secretKey)),
    ev: L.decodeWrapForIdentity(wire(toW), to.secretKey),
    own: selfW ? L.decodeWrapForIdentity(wire(selfW), from.secretKey) : null,
  };
};
const tapStream = <A>(s: Stream.Stream<A>, out: Array<A>) =>
  Effect.forkScoped(
    Stream.runForEach(s, (x) => Effect.sync(() => out.push(x))),
  );
const fetchTr = (evs: ReadonlyArray<NT.Event>) =>
  T.stubPlainTransport([], () => true, { fetch: () => Effect.succeed(evs) });
const expectNoSecrets = (
  evs: ReadonlyArray<L.InspectorEvent>,
  ids: ReadonlyArray<L.LinkstrIdentityService>,
  extra: ReadonlyArray<string>,
) => {
  const secrets = [
    ...extra,
    ...ids.flatMap(({ secretKey: sk }) => [
      Buffer.from(sk).toString("hex"),
      L.encodeNsec(sk),
      JSON.stringify(sk),
      JSON.stringify(Array.from(sk)),
    ]),
  ];
  expect(evs.length).toBeGreaterThan(0);
  for (const e of evs) {
    const j = JSON.stringify(e);
    for (const s of secrets) expect(j, lbl(e)).not.toContain(s);
  }
};
const cursorRec = () => {
  const saved: Array<L.UnixSeconds> = [];
  let cur: L.UnixSeconds | null = null;
  const layer = Layer.succeed(L.InboxCursorStore, {
    load: Effect.sync(() => cur),
    save: (n) => Effect.sync(() => void ((cur = n), saved.push(n))),
  });
  return { layer, saved };
};
const runInbox = <A, E>(
  fakes: Array<[L.RelayUrl, T.FakeRelay]>,
  o: {
    since?: L.UnixSeconds;
    cursorStore?: Layer.Layer<L.InboxCursorStore>;
    handledStore?: Layer.Layer<L.HandledWrapStore>;
    autoAck?: boolean;
    fetch?: L.NostrTransportService["fetch"];
  },
  body: (h: {
    readonly feed: L.WrapInboxFeed;
    readonly collected: Array<L.DeliveredInboxEvent>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) => {
  const tr = Layer.succeed(L.NostrTransport, {
    ...L.makeRelayPoolTransport(T.poolFor(new Map(fakes))),
    fetch: o.fetch ?? (() => Effect.succeed([])),
  });
  const opts = {
    resubscribeDelay: Duration.millis(10),
    ...(o.since === undefined ? {} : { since: o.since }),
  };
  return runOk(
    tr,
    Effect.gen(function* () {
      const feed = yield* (yield* L.WrapInbox).open(opts);
      const collected: Array<L.DeliveredInboxEvent> = [];
      const onEv = (ev: L.DeliveredInboxEvent) =>
        Effect.andThen(
          Effect.sync(() => collected.push(ev)),
          o.autoAck === false ? Effect.void : ev.ack,
        );
      yield* Effect.forkScoped(Stream.runForEach(feed.events, onEv));
      return yield* body({ feed, collected });
    }),
    { relays: fakes.map(([u]) => u), ...o },
  );
};

it("validates domain, identity, secp256k1, NIP-59 unwrap/auth, HTTP auth, and push wraps", () => {
  const badU = [
    "ws://r.test",
    "https://r.test",
    "r.test",
    "ws://localhost.evil.test",
    "wss://u:p@r.test",
  ];
  for (const u of badU) is(S.is(L.RelayUrl)(u), false);
  is(L.isPubkey("0".repeat(63) + "1"), true);
  is(L.isPubkey("0".repeat(63) + "5"), false);
  const npRelays = ["wss://r.test", "https://bad", "wss://r.test"];
  const np = NT.nip19.nprofileEncode({ pubkey: pk1, relays: npRelays });
  eq(L.decodeNprofile(` ${np} `), { pubkey: pk1, relays: ["wss://r.test"] });
  is(L.decodeNprofilePubkey(np), pk1);
  is(L.decodeNprofile(NT.nip19.npubEncode(pk1)), null);
  const sk2 = L.NostrSecretKey.make(new Uint8Array(32).fill(2));
  const pk2 = L.Pubkey.make(NT.getPublicKey(sk2));
  eq(L.deriveConversationKey(sk1, pk2), L.deriveConversationKey(sk2, pk1));
  is(L.parsePubkey(NT.nip19.npubEncode(pk1)), pk1);
  is(L.parsePubkey(pk1.toUpperCase()), pk1);
  const one = new Uint8Array(32);
  one[31] = 1;
  const ordHex =
    "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141";
  const ord = Uint8Array.from(Buffer.from(ordHex, "hex"));
  const ordM1 = Uint8Array.from(ord);
  ordM1[31] = 0x40;
  const kChk = [
    [new Uint8Array(31), false],
    [new Uint8Array(33), false],
    [new Uint8Array(32), false],
    [one, true],
    [ordM1, true],
    [ord, false],
    [new Uint8Array(32).fill(0xff), false],
  ] as const;
  for (const [b, v] of kChk) is(SECP.isValidSecp256k1SecretKey(b), v);
  for (let i = 0; i < 10; i++) {
    const [a, b] = [NT.generateSecretKey(), NT.generateSecretKey()];
    const [pA, pB] = [NT.getPublicKey(a), NT.getPublicKey(b)];
    is(SECP.secp256k1PublicKey(a, createECDH), pA);
    const k1 = SECP.nip44ConversationKey(a, pB, createECDH);
    eq(k1, getConversationKey(a, pB));
    eq(k1, SECP.nip44ConversationKey(b, pA, createECDH));
  }
  SECP.clearVerifiedEventCache();
  const s = mkEv(0, [], '{"name":"a"}', 1_700_000_000);
  const cl = (): NT.Event => JSON.parse(JSON.stringify(s));
  const spy = vi.fn(NT.verifyEvent);
  is(SECP.verifyNostrEvent(cl(), spy), true);
  is(SECP.verifyNostrEvent(cl(), spy), true);
  is(spy.mock.calls.length, 1);
  is(SECP.verifyNostrEvent({ ...cl(), content: '{"x":1}' }, spy), false);
  is(spy.mock.calls.length, 1);
  const badSig = (s.sig[0] === "0" ? "1" : "0") + s.sig.slice(1);
  is(SECP.verifyNostrEvent({ ...cl(), sig: badSig }, spy), false);
  is(spy.mock.calls.length, 2);
  const mkW = (t: number) =>
    S.decodeUnknownSync(I.SignedWrapEvent)(wrapFrom(t));
  const unw = (ev: I.SignedWrapEvent) => Del.unwrapToRumor(ev, bob.secretKey);
  const decB = (ev: unknown) => L.decodeWrapForIdentity(ev, bob.secretKey);
  const t = nowSec();
  const w = mkW(t);
  for (const ev of [w, mkW(1), mkW(t + 300)])
    is(Result.isSuccess(unw(ev)), true);
  fail(
    unw(new I.SignedWrapEvent({ ...w, sig: "00".repeat(64) })),
    "invalid-wrap",
  );
  const wExtra = new I.SignedWrapEvent({ ...w, tags: [...w.tags, ["p", aPk]] });
  fail(unw(wExtra), "invalid-wrap");
  fail(unw(mkW(t + 3600)), "invalid-rumor-timestamp");
  fail(unw(mkW(1.5)), "malformed-rumor");
  const ver = (c: string) => {
    const ev = wrapFrom(1_700_000_000, c);
    is(NT.verifyEvent(ev) && ev[NT.verifiedSymbol] === true, true);
    return ev;
  };
  const chg = ver("hello");
  chg.content = ver("other").content;
  const badAt = { ...ver("hello"), created_at: 1_700_000_001 };
  for (const bad of [chg, badAt])
    has(decB(bad), { wrapId: bad.id, reason: "invalid-wrap" });
  has(decB(wrapFrom(1_700_000_000)), { from: aPk, body: { text: "hello" } });
  const wWrong = L.decodeWrapForIdentity(
    wrapFrom(1_700_000_000),
    T.makeIdentity().secretKey,
  );
  is(wWrong._tag, "WrapDropped");
  const decHdr = (h: string, uSafe: boolean): I.SignedPlainEvent => {
    is(h.startsWith("Nostr "), true);
    const raw = uSafe
      ? h.slice(6).replace(/-/g, "+").replace(/_/g, "/")
      : h.slice(6);
    const pad = "=".repeat((4 - (raw.length % 4)) % 4);
    const bs = Uint8Array.from(atob(raw + pad), (c) => c.charCodeAt(0));
    const json: unknown = JSON.parse(new TextDecoder().decode(bs));
    return S.decodeUnknownSync(L.SignedPlainEvent)(json);
  };
  const sha =
    "b08f138c9be318d9b407adf4f9c3f4248189aa3b15de606b93b3f0a2f31a465f";
  const bl = L.makeBlossomUploadAuthHeader(
    { sha256: sha, serverDomain: "bl.test" },
    sk1,
    now,
  );
  expect(bl.slice(6)).not.toMatch(/[+/=]/);
  const bEv = decHdr(bl, true);
  is(NT.verifyEvent(bEv) && bEv.kind === 24242 && bEv.pubkey === pk1, true);
  is(bEv.content, "Upload Blob");
  is(
    tagStr(bEv.tags),
    `t|upload;expiration|${now + 600};x|${sha};server|bl.test`,
  );
  const pl = { mintUrl: "https://mint.test" };
  const n98Req = {
    url: "https://np.test/m",
    method: "PUT",
    payload: pl,
  } as const;
  const n98 = decHdr(L.makeNip98AuthHeader(n98Req, sk1, now), false);
  is(NT.verifyEvent(n98) && n98.kind === 27235 && n98.content === "", true);
  is(
    tagStr(n98.tags),
    `u|https://np.test/m;method|PUT;payload|${NT.nip98.hashPayload(pl)}`,
  );
  const sub = L.makePushOwnershipProof(
    { action: "subscribe", challenge: "c1" },
    sk1,
    now,
  );
  const un = L.makePushOwnershipProof(
    { action: "unsubscribe", challenge: "c2" },
    sk1,
    now,
  );
  is(sub.content, "linky-push-subscribe");
  is(un.content, "linky-push-unsubscribe");
  has(ok(L.verifyPushOwnershipProof(sub)), {
    action: "subscribe",
    challenge: "c1",
  });
  const res = (tags: string[][], content = sub.content) =>
    NT.finalizeEvent({ kind: sub.kind, created_at: now, tags, content }, sk1);
  const swapPk = sub.tags.map((x) => (x[0] === "pubkey" ? ["pubkey", pk2] : x));
  const pFails: Array<[unknown, string]> = [
    [res(sub.tags, "bad"), "wrong-content"],
    [res([...sub.tags, ["challenge", "c2"]]), "invalid-challenge"],
    [{ ...sub, sig: "00".repeat(64) }, "invalid-signature"],
    [res([...sub.tags, ["pubkey", sub.pubkey]]), "invalid-pubkey-tag"],
    [res(swapPk), "invalid-pubkey"],
  ];
  for (const [ev, r] of pFails) fail(L.verifyPushOwnershipProof(ev), r);
  const pSk = NT.generateSecretKey();
  const mkP = (tags: string[][]) =>
    NT.finalizeEvent({ kind: 1059, created_at: now, content: "ct", tags }, pSk);
  const vp = mkP([
    ["p", bPk, "wss://a.test"],
    ["p", bPk, "wss://b.test"],
    ["linky", "push"],
  ]);
  eq(ok(L.decodePushWrap(vp)), {
    wrapId: vp.id,
    recipient: bPk,
    createdAt: now,
  });
  fail(L.decodePushWrap({ ...vp, content: "x" }), "invalid-signature");
  const twoP = mkP([
    ["p", bPk],
    ["p", aPk],
    ["linky", "push"],
  ]);
  fail(L.decodePushWrap(twoP), "unexpected-recipient-count");
});

it("enforces wrap wire formats, delivery order, loopback guard, tokens, bank offers, and app messages", async () => {
  const txtD = (extra = {}) =>
    new L.TextMessageDraft({
      ...base,
      content: L.MessageText.make("hi"),
      ...extra,
    });
  const t1 = await sendW(L.Chat, (c) => c.sendText(txtD()));
  is(t1.rumor.id, NT.getEventHash(t1.rumor));
  is(t1.rumor.kind === 14 && t1.rumor.content === "hi", true);
  is(tagStr(t1.rumor.tags), `p|${bPk};p|${aPk};client|${cid}`);
  has(t1.own, {
    _tag: "OwnChatMessageConfirmed",
    messageId: t1.rumor.id,
    to: bPk,
    clientId: cid,
  });
  const tR = await sendW(L.Chat, (c) =>
    c.sendText(txtD({ replyTo: replyId, root: rootId })),
  );
  is(tagStr(tR.rumor.tags.slice(3)), `e|${rootId}||root;e|${replyId}||reply`);
  const tO = await sendW(L.Chat, (c) => c.sendText(txtD({ replyTo: replyId })));
  is(tagStr(tO.rumor.tags.slice(3)), `e|${replyId}||root;e|${replyId}||reply`);
  const imgD = new L.ImageMessageDraft({ ...base, image });
  const imgS = await sendW(L.Chat, (c) => c.sendImage(imgD));
  const imgTags = `p|${bPk};p|${aPk};client|${cid};file-type|image/jpeg;encryption-algorithm|aes-gcm;decryption-key|${image.key};decryption-nonce|${image.nonce};x|${image.encryptedSha256};ox|${image.originalSha256};size|1234;dim|640x480;encoding|base64`;
  is(tagStr(imgS.rumor.tags), imgTags);
  has(imgS.ev, { _tag: "ChatMessageReceived", body: { image } });
  const rawI = new L.PrivateImage({ ...image, storageEncoding: "raw" });
  const rawD = new L.ImageMessageDraft({ ...base, image: rawI });
  const rawS = await sendW(L.Chat, (c) => c.sendImage(rawD));
  expect(tagStr(rawS.rumor.tags)).not.toContain("encoding|base64");
  const delD = new L.DeleteMessageDraft({
    ...base,
    deleteOf: targetId,
    deleteOfKind: "image",
  });
  const delS = await sendW(L.Chat, (c) => c.deleteMessage(delD));
  is(delS.rumor.kind === 5 && delS.rumor.content === "", true);
  is(
    tagStr(delS.rumor.tags),
    `p|${bPk};p|${aPk};e|${targetId};k|15;client|${cid}`,
  );
  has(delS.ev, { _tag: "ChatMessageDeleted", deleteOf: targetId });
  const decBob = (content: string) => {
    const r = I.rumorWithHash({
      pubkey: bPk,
      created_at: now,
      kind: 14,
      tags: [["p", aPk]],
      content,
    });
    return L.decodeWrapForIdentity(
      wire(Del.wrapRumorFor(r, bob.secretKey, aPk)),
      alice.secretKey,
    );
  };
  for (const c of [token, `cashu:${token}`])
    has(decBob(c), { body: { _tag: "TokenBody", token } });
  const nut18 = JSON.stringify({
    id: "p1",
    mint: "https://mint.test",
    unit: "sat",
    proofs: [{ id: "00ad268c4d1f5826", amount: 8, secret: "s", C: "02ab" }],
  });
  has(decBob(nut18), { body: { _tag: "TextBody", text: nut18 } });
  const nest = encrypt("nested", getConversationKey(bob.secretKey, aPk));
  drop(decBob(nest), "nested-payload");
  const pr = (amount: number, i: number) => ({
    amount,
    id: "009a1f293253e41e",
    secret: `s-${i}`,
    C: `c-${i}`,
  });
  const tokV3 = v3({
    token: [{ mint: "https://m.test", proofs: [pr(2, 1), pr(4, 2)] }],
    unit: "sat",
  });
  eq(L.parseCashuToken(tokV3), {
    amount: 6,
    mint: "https://m.test",
    unit: "sat",
  });
  const v4Proofs = [4, 16].map((a, i) => ({
    amount: Amount.from(a),
    id: "009a1f293253e41e",
    secret: `s-${i}`,
    C: `02${"ab".repeat(32)}`,
  }));
  const v4 = getEncodedToken({
    mint: "https://m.test",
    unit: "sat",
    proofs: v4Proofs,
  });
  is(v4.startsWith("cashuB"), true);
  eq(L.parseCashuToken(v4), {
    amount: 20,
    mint: "https://m.test",
    unit: "sat",
  });
  const mm = v3({
    token: [
      { mint: "https://a.test", proofs: [pr(1, 1)] },
      { mint: "https://b.test", proofs: [pr(2, 2)] },
    ],
  });
  const emptyTok = v3({ token: [{ mint: "https://m.test", proofs: [] }] });
  for (const bad of ["cashuA hi", emptyTok, mm, nut18])
    is(L.parseCashuToken(bad), null);
  for (const s of [token, `cashu:${token}`, `web+cashu://${token}`])
    is(L.extractWholeCashuToken(s), token);
  is(L.extractWholeCashuToken(`here is ${token} thanks`), null);
  const rctD = new L.ReactionDraft({
    ...base,
    target: rootId,
    targetKind: "text",
    targetAuthor: bPk,
    emoji: L.Emoji.make("👍"),
  });
  const rctS = await sendW(L.Reactions, (r) => r.react(rctD));
  has(rctS.ev, {
    _tag: "ReactionAdded",
    reactionId: rctS.rumor.id,
    target: rootId,
    emoji: "👍",
  });
  const retD = new L.RetractionDraft({
    to: bPk,
    reactionIds: [rootId, replyId],
    clientId: cid,
  });
  const retS = await sendW(L.Reactions, (r) => r.retract(retD));
  has(retS.ev, { _tag: "ReactionRetracted", reactionIds: [rootId, replyId] });
  const decB = (ev: unknown) =>
    L.decodeWrapForIdentity(wire(ev), bob.secretKey);
  const sealFor = (j: unknown, a: L.LinkstrIdentityService, to: L.Pubkey) => {
    const ct = encrypt(JSON.stringify(j), getConversationKey(a.secretKey, to));
    return mkEv(13, [], ct, now, a);
  };
  const badS = sealFor(rctS.rumor, alice, bPk);
  const flip = badS.sig.slice(0, -1) + (badS.sig.endsWith("0") ? "1" : "0");
  const fIdS = sealFor({ ...rctS.rumor, id: "11".repeat(32) }, alice, bPk);
  drop(decB(createWrap(fIdS, bPk)), "forged-rumor-id");
  drop(
    decB(createWrap(sealFor(rctS.rumor, T.makeIdentity(), bPk), bPk)),
    "sender-forged",
  );
  drop(decB(createWrap({ ...badS, sig: flip }, bPk)), "invalid-seal");
  const pnD1 = new L.PaymentNoticeDraft({ to: bPk, clientId: cid });
  const pnB = await sendW(L.PaymentNotices, (p) => p.send(pnD1));
  is(
    tagStr(pnB.rumor.tags),
    `p|${bPk};p|${aPk};client|${cid};linky|payment_notice`,
  );
  has(pnB.ev, {
    _tag: "PaymentNoticeReceived",
    from: aPk,
    context: null,
    offerId: null,
  });
  const pnD2 = new L.PaymentNoticeDraft({
    to: bPk,
    context: "bank_payment_offer",
    offerId: "offer-1",
    clientId: cid,
  });
  const pnC = await sendW(L.PaymentNotices, (p) => p.send(pnD2));
  is(
    tagStr(pnC.rumor.tags.slice(4)),
    "context|bank_payment_offer;offer|offer-1",
  );
  const [sinceSec, seenUpToSec] = [U(1_753_000_000), U(1_753_999_000)];
  const srD = new L.SeenReceiptDraft({ ...base, sinceSec, seenUpToSec });
  const seenS = await sendW(L.SeenReceipts, (s) => s.send(srD));
  has(seenS.ev, { _tag: "SeenReceiptReceived", sinceSec, seenUpToSec });
  const badSR = I.rumorWithHash({
    ...new I.Rumor({ ...seenS.rumor, content: String(sinceSec) }),
    tags: seenS.rumor.tags,
  });
  drop(
    decB(Del.wrapRumorFor(badSR, alice.secretKey, bPk)),
    "invalid-seen-receipt",
  );
  const oid = L.BankOfferId.make("offer-1");
  const bo = (status: L.BankOfferStatus, to = bPk, offerer = aPk) =>
    new L.BankOfferDraft({
      ...base,
      to,
      offerId: oid,
      offerer,
      status,
      amountText: "1 000 Kč",
      text: "Bankovní platba byla označena jako zaplacená.",
      amountSat: 50_000,
      initiatedAtSec: U(now - 120),
      expiresAtSec: U(now + 300),
      extensionSec: 60,
      spdPayload: "SPD*1.0*ACC:CZ123",
    });
  const sendBo = (d: L.BankOfferDraft, f = alice, t = bob) =>
    sendW(L.BankOffers, (b) => b.send(d), f, t);
  const boP = await sendBo(bo("bank_paid", aPk), bob, alice);
  const boTags = `p|${aPk};p|${bPk};client|${cid};offer|${oid};offerer|${aPk};linky|bank_payment_offer;status|bank_paid`;
  is(tagStr(boP.rumor.tags), boTags);
  const boJson = `{"amountText":"1 000 Kč","offerId":"offer-1","offererPublicKey":"${aPk}","status":"bank_paid","statusUpdatedAtSec":1754000000,"text":"Bankovní platba byla označena jako zaplacená.","type":"linky.bank_payment_offer","version":1,"initiatedAtSec":1753999880,"bankPaidAtSec":1754000000,"expiresAtSec":1754000300,"extensionSec":60,"amountSat":50000,"spdPayload":"SPD*1.0*ACC:CZ123"}`;
  is(boP.rumor.content, boJson);
  has(boP.ev, {
    _tag: "BankOfferSnapshotReceived",
    from: bPk,
    offerId: oid,
    bankPaidAtSec: now,
  });
  const boOwn = await sendBo(bo("offered"));
  has(boOwn.own, {
    _tag: "OwnBankOfferSnapshotConfirmed",
    to: bPk,
    offerer: aPk,
  });
  drop((await sendBo(bo("offered", aPk), bob, alice)).ev, "invalid-bank-offer");
  drop(
    (await sendBo(bo("bank_paid", bPk, T.makeIdentity().pubkey))).ev,
    "invalid-bank-offer",
  );
  const deliver = (
    order: Del.WrapDeliveryOrder,
    acc: (r: string | null) => boolean,
  ) => {
    const rs: Array<string | null> = [];
    const transport = T.stubWrapTransportService(
      [],
      (w) => (rs.push(T.recipientOf(w)), acc(T.recipientOf(w))),
    );
    const ctx = {
      identity: alice,
      transport,
      relayPolicy: { readRelays: [rA], writeRelays: [rA] },
    };
    const p = { rumor: t1.rumor, peer: bPk, clientId: cid, sentAt: now, order };
    return Effect.runPromiseExit(Del.deliverRumorToPeer(ctx, p)).then(
      (exit) => ({ exit, rs }),
    );
  };
  const r1 = await deliver("recipientFirst", () => false);
  assert(Exit.isFailure(r1.exit));
  const f1 = Option.getOrThrow(Cause.findErrorOption(r1.exit.cause));
  is(r1.rs.join() === bPk && f1 instanceof L.NoRelayReachable, true);
  eq(f1.selfCopy.acceptedBy, []);
  const r2 = await deliver("recipientFirst", (r) => r === bPk);
  assert(Exit.isSuccess(r2.exit));
  is(r2.rs.join(), `${bPk},${aPk}`);
  is(r2.exit.value.recipientCopy.accepted, true);
  is(r2.exit.value.selfCopy.accepted, false);
  const r3 = await deliver("selfFirst", (r) => r === aPk);
  assert(Exit.isFailure(r3.exit));
  const f3 = Option.getOrThrow(Cause.findErrorOption(r3.exit.cause));
  is(f3 instanceof L.RecipientNotReached && f3.selfCopy.accepted, true);
  is(f3.recipientCopy.accepted, false);
  let conn = false;
  const tr = L.makeRelayPoolTransport({
    ensureRelay: async () => ((conn = true), Promise.reject(new Error("nope"))),
  });
  const loc = L.RelayUrl.make("ws://localhost:7777");
  const w0 = Del.wrapRumorFor(t1.rumor, alice.secretKey, aPk);
  is((await Effect.runPromise(tr.publish([loc], w0)))[0]?.accepted, false);
  is(Exit.isFailure(await Effect.runPromiseExit(tr.fetch(loc, {}))), true);
  const subEx = await Effect.runPromiseExit(tr.subscribe(loc, [{}], () => {}));
  is(Exit.isFailure(subEx) && !conn, true);
  const pub: Array<I.SignedWrapEvent> = [];
  const npR = L.RelayUrl.make("wss://payee-inbox.test");
  const n18D = new L.TokenMessageDraft({
    to: bPk,
    token: L.PaymentRequestPayloadText.make(nut18),
    recipientRelays: [npR, rA],
    clientId: cid,
  });
  const rAB = { relays: [rA, rB] };
  const tokOk = await call(
    T.stubWrapTransport(pub),
    L.Chat,
    (c) => c.sendToken(n18D),
    rAB,
  );
  eq(tokOk.recipientCopy.acceptedBy, [rA, rB, npR]);
  eq(tokOk.selfCopy.acceptedBy, [rA, rB]);
  const bWrap = pub.find((w) => T.recipientOf(w) === bPk)!;
  is(ok(Del.unwrapToRumor(bWrap, bob.secretKey)).content, nut18);
  pub.length = 0;
  const tokTr = T.stubWrapTransport(pub, (w) => T.recipientOf(w) === aPk);
  const cTok = new L.TokenMessageDraft({
    to: bPk,
    token: L.CashuTokenText.make(token),
    clientId: cid,
  });
  const tokFail = await runExit(
    tokTr,
    Effect.flatMap(L.Chat, (c) => c.sendToken(cTok)),
    rAB,
  );
  eq(
    tokFail,
    Exit.fail(
      expect.objectContaining({ _tag: "NoRelayReachable", clientId: cid }),
    ),
  );
  eq(pub.map(T.recipientOf), [bPk]);
  const boSf = bo("bank_details_sent");
  pub.length = 0;
  await call(T.stubWrapTransport(pub), L.BankOffers, (b) => b.send(boSf));
  eq(pub.map(T.recipientOf), [aPk, bPk]);
  pub.length = 0;
  const boTr = T.stubWrapTransport(pub, (w) => T.recipientOf(w) === bPk);
  const boFail = await runExit(
    boTr,
    Effect.flatMap(L.BankOffers, (b) => b.send(boSf)),
  );
  eq(boFail, Exit.fail(expect.objectContaining({ _tag: "NoRelayReachable" })));
  eq(pub.map(T.recipientOf), [aPk]);
  const chS = S.Struct({
    v: S.Literal(1),
    type: S.Literal("Pay"),
    id: S.String,
    czk: S.Int,
  });
  const ch = L.appMessageChannel(L.AppNamespace.make("platitprosim"), chS);
  const rec = { v: 1, type: "Pay", id: "p1", czk: 12300 } as const;
  const amS = await sendW(L.AppMessages, (m) =>
    m.send(ch.draft(bPk, rec, { clientId: cid })),
  );
  is(amS.pub.length === 1 && T.recipientOf(amS.pub[0]!) === bPk, true);
  is(T.hasPushMarker(amS.pub[0]!), false);
  assert(amS.ev instanceof L.AppMessageReceived);
  eq(ch.decode(amS.ev), Option.some(rec));
  const badAm = [
    { app: L.AppNamespace.make("other") },
    { content: '{"v":2}' },
    { content: "x" },
  ];
  for (const bad of badAm)
    eq(
      ch.decode(new L.AppMessageReceived({ ...amS.ev, ...bad })),
      Option.none(),
    );
});

it("runs AppData, MuteList, RelayLists, Profiles, ProfileWatch, Listings, shared, and redaction", async () => {
  const id = L.AppDataIdentifier.make("platitprosim:employee-device");
  const pub: Array<I.SignedPlainEvent> = [];
  const adD = new L.AppDataDraft({
    identifier: id,
    tags: [["p", bPk]],
    content: "att",
  });
  const adPub = await call(T.stubPlainTransport(pub), L.AppData, (s) =>
    s.publish(adD),
  );
  has(pub[0], { id: adPub.eventId, kind: 30078, content: "att" });
  is(tagStr(pub[0]!.tags), `d|${id};p|${bPk}`);
  const adEv = (d: string, c: string, at: number, who = alice) =>
    mkEv(
      30078,
      [
        ["d", d],
        ["p", bPk],
      ],
      c,
      at,
      who,
    );
  const adEvs = [
    adEv(id, "old", now),
    adEv(id, "new", now + 100),
    adEv(id, "other", now + 50, carol),
    adEv("u", "x", now + 60, carol),
  ];
  const adQ = new L.AppDataQuery({ identifiers: [id], taggedPubkeys: [bPk] });
  const adF = await call(fetchTr(adEvs), L.AppData, (s) => s.fetch(adQ));
  const adTxt = adF.map((e) => `${e.author}:${e.content}`);
  eq(adTxt, [`${aPk}:new`, `${cPk}:other`]);
  is(adF[0]?.event.sig, adEvs[1]?.sig);
  pub.length = 0;
  const chgs = [
    new L.MuteListChange({ pubkey: bPk, muted: true, at: U(200) }),
    new L.MuteListChange({ pubkey: cPk, muted: false, at: U(150) }),
  ];
  const mlTr = T.stubPlainTransport(pub, () => true, {
    fetch: () => Effect.sync(() => [...pub]),
  });
  await call(mlTr, L.MuteList, (m) => m.publishMuteList([bPk, cPk]));
  is(pub[0]?.kind === 10000 && pub[0]?.content === "", true);
  is(NT.verifyEvent(pub[0]!), true);
  eq(I.tagValues(pub[0]!.tags, "p"), [bPk, cPk]);
  pub.length = 0;
  await call(mlTr, L.MuteList, (m) =>
    m.publishMuteList([bPk], { changes: chgs }),
  );
  expect(pub[0]!.content).not.toContain(cPk);
  const mlOwn = await call(mlTr, L.MuteList, (m) => m.fetchOwnMuteList());
  eq(mlOwn?.changes, chgs);
  const forEv = [mkEv(10000, [["p", bPk]], "foreign", 200)];
  const mlFor = await call(fetchTr(forEv), L.MuteList, (m) =>
    m.fetchOwnMuteList(),
  );
  has(mlFor, { pubkeys: [bPk], changes: [] });
  const [r1, r2, rDm] = [
    L.RelayUrl.make("wss://one.test"),
    L.RelayUrl.make("wss://two.test"),
    L.RelayUrl.make("wss://dm.test"),
  ];
  pub.length = 0;
  const rlD = new L.RelayListsDraft({
    relays: [
      new L.RelayListEntry({ relay: r1, marker: "read" }),
      new L.RelayListEntry({ relay: r2, marker: null }),
    ],
    dmRelays: [rDm],
  });
  await call(T.stubPlainTransport(pub), L.RelayLists, (s) =>
    s.publishRelayLists(rlD),
  );
  is(tagStr(pub.find((e) => e.kind === 10002)!.tags), `r|${r1}|read;r|${r2}`);
  is(tagStr(pub.find((e) => e.kind === 10050)!.tags), `relay|${rDm}`);
  const rT = [
    ["r", r1, "read"],
    ["r", r2],
    ["r", rDm, "bad"],
    ["r", "x"],
    ["e", "x"],
  ];
  const rlEvs = [
    mkEv(10002, rT, "", now + 10),
    mkEv(10002, [["r", r1]], "", now + 5),
    mkEv(
      10050,
      [
        ["relay", rDm],
        ["relay", "bad"],
      ],
      "",
      now + 7,
    ),
  ];
  const rlF = await call(fetchTr(rlEvs), L.RelayLists, (s) =>
    s.fetchOwnRelayLists(),
  );
  const rlStr = rlF.relays?.map((r) => `${r.relay}:${r.marker}`);
  eq(rlStr, [`${r1}:read`, `${r2}:null`, `${rDm}:null`]);
  eq(rlF.dmRelays, [rDm]);
  pub.length = 0;
  const rawP = {
    name: "alice",
    website: "https://a.test",
    bot: false,
    nested: { tags: ["a", 1, null] },
  };
  const pTr = T.stubPlainTransport(pub, () => true, {
    fetch: () => Effect.succeed([mkEv(0, [], JSON.stringify(rawP))]),
  });
  await runOk(
    pTr,
    Effect.gen(function* () {
      const ps = yield* L.Profiles;
      const f = yield* ps.fetchProfile(aPk);
      const m1 = new L.ProfileMetadata({ ...f.profile!.metadata, name: "bob" });
      yield* ps.publishProfile(m1);
      const m2 = new L.ProfileMetadata({
        name: "alice",
        displayName: "Alice",
        lud16: "a@p.test",
        about: "",
      });
      yield* ps.publishProfile(m2);
    }),
  );
  eq(JSON.parse(pub[0]!.content), { ...rawP, name: "bob" });
  is(NT.verifyEvent(pub[1]!), true);
  eq(JSON.parse(pub[1]!.content), {
    name: "alice",
    display_name: "Alice",
    lud16: "a@p.test",
  });
  const watchFeed = async <A>(
    open: Effect.Effect<
      Stream.Stream<A>,
      unknown,
      L.LinkstrServices | Scope.Scope
    >,
    evs: ReadonlyArray<NT.Event>,
    o: RunOpts & { subs?: number },
  ) => {
    const fns: Array<(e: NT.Event) => void> = [];
    const facts: Array<A> = [];
    const ins: Array<L.InspectorEvent> = [];
    const tr = Layer.succeed(L.NostrTransport, {
      publish: () => Effect.die("u"),
      subscribe: (_r, _f, onE) =>
        Effect.suspend(() => (fns.push(onE), Effect.never)),
      fetch: () => Effect.die("u"),
    });
    await runOk(
      tr,
      Effect.gen(function* () {
        yield* tapStream((yield* L.Inspector).events, ins);
        yield* tapStream(yield* open, facts);
        yield* T.eventually(() => fns.length === (o.subs ?? 1));
        for (const e of evs) fns[0]!(e);
        const routed = () =>
          ins.filter((e) => e._tag === "ProfileWatchRouted").length;
        yield* T.eventually(() => routed() === evs.length);
      }),
      o,
    );
    return { facts, ins };
  };
  const pEvs = [
    mkEv(0, [], '{"name":"c"}', now + 1, carol),
    { ...mkEv(0, [], '{"name":"a"}', now + 2), content: '{"name":"x"}' },
    mkEv(1, [], "note", now + 3),
  ];
  const pwOpen = Effect.flatMap(L.ProfileWatch, (w) => w.watch([aPk]));
  const pRes = await watchFeed(pwOpen, pEvs, { relays: [rA, rB], subs: 4 });
  const isPDrop = (e: L.InspectorEvent) =>
    e._tag === "ProfileWatchRouted" && e.event instanceof L.ProfileEventDropped;
  is(pRes.facts.length === 0 && pRes.ins.filter(isPDrop).length === 3, true);
  const eggs = new L.Listing({
    id: "eggs",
    side: "offer",
    title: "Domácí vajíčka",
    amount: L.ListingAmount.make("90"),
    currency: L.ListingCurrency.make("CZK"),
    unit: "za 10 ks",
    description: "Z volného chovu.\nVyzvednutí v Brně.",
    image,
  });
  const honey = new L.Listing({ ...eggs, id: "honey", title: "Med" });
  const doc = new L.ListingsDocument({ cash: "offer", listings: [eggs] });
  const pubL = async (d: L.ListingsDraft) => {
    const out: Array<I.SignedPlainEvent> = [];
    await call(T.stubPlainTransport(out), L.Listings, (l) => l.publish(d));
    return out;
  };
  const readL = (ev: NT.Event, id: L.LinkstrIdentityService) =>
    watchFeed(
      Effect.flatMap(L.Listings, (l) => l.watch([aPk])),
      [ev],
      { id },
    );
  const [c1] = await pubL(
    new L.ListingsDraft({ document: doc, recipients: [bPk, cPk] }),
  );
  is(c1!.kind === L.LISTINGS_KIND && !c1!.content.includes("vajíčka"), true);
  const bRead = await readL(c1!, bob);
  const rJ = JSON.stringify(
    bRead.ins.filter((e) => e._tag === "ProfileWatchRouted"),
  );
  is(
    rJ.includes(image.url) &&
      !rJ.includes(image.key) &&
      !rJ.includes(image.nonce),
    true,
  );
  eq(bRead.facts[0]?.document, doc);
  eq((await readL(c1!, carol)).facts[0]?.document, doc);
  for (const other of [alice, T.makeIdentity()])
    eq((await readL(c1!, other)).facts[0]?.document, L.emptyListingsDocument);
  const audL = [
    new L.ListingsAudience({ listings: [honey], recipients: [bPk] }),
  ];
  const audD = new L.ListingsDraft({
    document: doc,
    recipients: [bPk, cPk],
    audiences: audL,
  });
  const [aud] = await pubL(audD);
  is(aud!.content.includes("Med"), false);
  eq((await readL(aud!, bob)).facts[0]?.document.listings, [eggs, honey]);
  eq((await readL(aud!, carol)).facts[0]?.document, doc);
  const sLens = aud!.tags
    .filter((t) => t[0] === "slot")
    .map((t) => t[3]?.length);
  is(new Set(sLens).size, 1);
  const sTags = aud!.tags
    .filter((t) => t[0] !== "part")
    .map((t) => (t[0] === "slot" ? t.slice(0, 3) : t));
  const stripped = I.signPlainEvent(
    { kind: aud!.kind, content: aud!.content, tags: sTags },
    now,
    alice.secretKey,
  );
  eq((await readL(stripped, bob)).facts[0]?.document, doc);
  const desc = "x".repeat(L.LISTING_DESCRIPTION_MAX_LENGTH);
  const mkSh = (_: unknown, i: number) =>
    new L.SharedListing({
      author: cPk,
      listing: new L.Listing({ ...eggs, id: `l-${i}`, description: desc }),
    });
  const passedOn = Array.from({ length: 200 }, mkSh);
  const budDoc = new L.ListingsDocument({ listings: [eggs], passedOn });
  const bud = await pubL(
    new L.ListingsDraft({ document: budDoc, recipients: [bPk] }),
  );
  for (const ev of bud)
    expect(JSON.stringify(ev).length).toBeLessThanOrEqual(
      L.LISTINGS_MAX_EVENT_BYTES,
    );
  const bDoc = (await readL(bud[0]!, bob)).facts[0]?.document;
  expect((bDoc?.passedOn ?? []).length).toBeGreaterThan(0);
  eq(bDoc?.listings, [eggs]);
  eq(bDoc?.passedOn, passedOn.slice(0, bDoc?.passedOn?.length));
  const badLEv = mkEv(L.LISTINGS_KIND, [
    ["d", "listings:2"],
    ["chunks", "2"],
  ]);
  const badL = await readL(badLEv, bob);
  const isBadC = (e: L.InspectorEvent) =>
    e._tag === "ProfileWatchRouted" &&
    e.event instanceof L.ListingsEventDropped &&
    e.event.reason === "malformed-chunk";
  is(badL.ins.some(isBadC), true);
  const shared = new L.SharedListing({ author: aPk, listing: eggs });
  const msg = L.sharedListingMessageText(shared, "Line one\nline two");
  eq(L.parseSharedListingMessage(msg), { note: "Line one\nline two", shared });
  const mkM = (p: unknown) =>
    `${L.SHARED_LISTING_MARKER_PREFIX}${Buffer.from(JSON.stringify(p)).toString("base64url")}`;
  const aNpub = L.encodeNpub(aPk);
  const bare = L.sharedListingMessageText(shared, "");
  const badSh = [
    `${bare}\nP.S.`,
    `E\nnostr:${aNpub}\n${L.SHARED_LISTING_MARKER_PREFIX}bm90IGpzb24`,
    `E\nnostr:${aNpub}\n${mkM({ author: aPk, listing: { id: "e" } })}`,
    bare.replace(aNpub, L.encodeNpub(bPk)),
    mkM({ author: aPk, listing: eggs }),
  ];
  for (const bad of badSh) is(L.parseSharedListingMessage(bad), null);
  const imgR = I.redactInspectorSecrets({
    op: { _tag: "chat.image", draft: { image } },
    list: [image],
  });
  const imgJ = JSON.stringify(imgR);
  is(!imgJ.includes(image.key) && !imgJ.includes(image.nonce), true);
  is(imgJ.includes(image.url), true);
  const esc =
    '{"mint":"https://m.test","unit":"sat","\\u0070roofs":[{"id":"00","amount":1,"secret":"s","C":"02"}]}';
  const raw = JSON.stringify({
    mint: "https://m.test",
    unit: "sat",
    proofs: [{ id: "00", amount: 1, secret: "s", C: "02" }],
  });
  const red = I.redactInspectorSecrets({
    params: { token },
    esc: { token: esc },
    raw,
    text: "hi\nlinky:listing:v1:eyJrZXkiOiIwMSJ9_-",
  });
  eq(red, {
    params: { token: "[redacted cashu token]" },
    esc: { token: "[redacted cashu token]" },
    raw: "[redacted cashu token]",
    text: "hi\nlinky:listing:v1:[redacted listing]",
  });
});

it("WrapInbox holds cursor, dedupes safely, persists handled wraps, and isolates seal keys", async () => {
  const rTags = [
    ["p", aPk],
    ["p", aPk],
    ["p", bPk],
    ["e", rootId],
    ["k", "14"],
    ["client", cid],
  ];
  const reactW = (emoji: string, rec = aPk) => {
    const r = I.rumorWithHash({
      pubkey: bPk,
      created_at: now,
      kind: 7,
      tags: rTags,
      content: emoji,
    });
    return Del.wrapRumorFor(r, bob.secretKey, rec);
  };
  const chatW = (content: string, rec = alice, snd = bob, kind = 14) => {
    const r = I.rumorWithHash({
      pubkey: snd.pubkey,
      created_at: U(nowSec()),
      kind,
      tags: [["p", rec.pubkey]],
      content,
    });
    return Del.wrapRumorFor(r, snd.secretKey, rec.pubkey);
  };
  let [older, newer]: [NT.Event, NT.Event] = [reactW("👍"), reactW("🔥")];
  while (older.created_at >= newer.created_at) {
    const [a, b] = [reactW("👍"), reactW("🔥")].sort(
      (x, y) => x.created_at - y.created_at,
    );
    [older, newer] = [a!, b!];
  }
  const [fA, s1] = [new T.FakeRelay(), cursorRec()];
  await runInbox(
    [[rA, fA]],
    { cursorStore: s1.layer, autoAck: false },
    ({ collected }) =>
      Effect.gen(function* () {
        yield* T.eventually(() => fA.subscriptions.length === 1);
        fA.emit(newer);
        fA.emit(older);
        fA.eose();
        yield* T.eventually(() => collected.length === 2);
        yield* Effect.sleep(Duration.millis(20));
        yield* collected[0]!.ack;
        eq(s1.saved, []);
        yield* collected[1]!.ack;
        eq(s1.saved, [newer.created_at]);
      }),
  );
  const [fBf, s2] = [new T.FakeRelay(), cursorRec()];
  const lastPage = Effect.runSync(Deferred.make<void>());
  let fetches = 0;
  const bfFetch = () =>
    fetches++ === 0
      ? Effect.succeed([older])
      : Effect.as(Deferred.await(lastPage), []);
  await runInbox(
    [[rA, fBf]],
    { cursorStore: s2.layer, fetch: bfFetch },
    ({ collected }) =>
      Effect.gen(function* () {
        yield* T.eventually(() => fBf.subscriptions.length === 1);
        fBf.eose();
        fBf.emit(newer);
        yield* T.eventually(() => collected.length === 2 && fetches === 2);
        eq(s2.saved, []);
        yield* Deferred.succeed(lastPage, undefined);
        yield* T.eventually(() => s2.saved.length === 1);
        eq(s2.saved, [newer.created_at]);
      }),
  );
  const [dA, dB] = [new T.FakeRelay(), new T.FakeRelay()];
  const [w1, w2] = [reactW("👍"), reactW("🔥")];
  const badEv = {
    id: "x",
    pubkey: aPk,
    created_at: 1,
    kind: 1059,
    tags: [],
    content: "x",
    sig: "x",
  };
  await runInbox(
    [
      [rA, dA],
      [rB, dB],
    ],
    {},
    ({ collected }) =>
      Effect.gen(function* () {
        yield* T.eventually(
          () => dA.subscriptions.length === 1 && dB.subscriptions.length === 1,
        );
        dA.emit({ ...w1, content: "not-a-seal" });
        yield* T.eventually(() => collected.length === 1);
        dB.emit(w1);
        dA.emit(w1);
        dB.emit(w2);
        dA.emit(reactW("👍", cPk));
        dA.emit(badEv);
        yield* T.eventually(() => collected.length === 5);
        const tags = collected.map((c) => c.event._tag).join();
        is(
          tags,
          "WrapDropped,ReactionAdded,ReactionAdded,WrapDropped,WrapDropped",
        );
        has(collected[0]?.event, { wrapId: w1.id, reason: "invalid-wrap" });
        drop(collected[3]?.event, "not-addressed-to-me");
        has(collected[4]?.event, { wrapId: null, reason: "malformed-wrap" });
      }),
  );
  const mkDev = () => {
    const hs = Effect.runSync(
      L.HandledWrapStore.pipe(Effect.provide(L.HandledWrapStore.inMemory)),
    );
    const handledStore = Layer.succeed(L.HandledWrapStore, hs);
    const cursorStore = cursorRec().layer;
    const stored: Array<NT.Event> = [];
    const start = () => {
      const fake = new T.FakeRelay();
      let walked = false;
      const fetch = (_r: L.RelayUrl, f: NT.Filter) =>
        Effect.sync(() => {
          const inWin = (w: NT.Event) =>
            w.created_at >= (f.since ?? 0) &&
            w.created_at <= (f.until ?? Number.MAX_SAFE_INTEGER);
          const pg = stored
            .filter(inWin)
            .sort((a, b) => b.created_at - a.created_at)
            .slice(0, f.limit ?? 200);
          if (pg.length === 0) walked = true;
          return pg;
        });
      const o = { since: U(nowSec() - 3600), cursorStore, handledStore, fetch };
      return runInbox([[rA, fake]], o, ({ collected }) =>
        Effect.gen(function* () {
          yield* T.eventually(() => fake.subscriptions.length === 1);
          fake.eose();
          yield* T.eventually(() => walked);
          yield* Effect.sleep(Duration.millis(50));
          return collected;
        }),
      );
    };
    return { stored, start };
  };
  const p1 = mkDev();
  p1.stored.push(chatW("1"), chatW("2"), chatW("3"));
  is((await p1.start()).length, 3);
  const fresh = chatW("4");
  p1.stored.push(fresh);
  is((await p1.start()).map((d) => d.wrapId).join(), fresh.id);
  const p2 = mkDev();
  const honest = chatW("honest");
  p2.stored.push(
    JSON.parse(JSON.stringify({ ...honest, sig: "00".repeat(64) })),
  );
  drop((await p2.start())[0]?.event, "invalid-wrap");
  p2.stored.splice(0, 1, honest);
  is((await p2.start()).map((d) => d.event._tag).join(), "ChatMessageReceived");
  const p3 = mkDev();
  p3.stored.push(chatW("{}", alice, bob, 30_078));
  await p3.start();
  drop((await p3.start())[0]?.event, "unsupported-kind");
  const fetch1 = (sk: L.NostrSecretKey, wrap: NT.Event) => {
    const tr = Layer.succeed(L.NostrTransport, {
      publish: () => Effect.succeed([]),
      subscribe: () => Effect.never,
      fetch: () => Effect.succeed([wrap]),
    });
    const id = { pubkey: L.derivePubkey(sk), secretKey: sk };
    return call(
      tr,
      L.WrapInbox,
      (i) => i.fetchWrapEvent(L.WrapId.make(wrap.id)),
      { id },
    );
  };
  const buf = L.NostrSecretKey.make(new Uint8Array(alice.secretKey));
  const fA1 = await fetch1(buf, chatW("to alice", alice));
  has(fA1, { _tag: "ChatMessageReceived", body: { text: "to alice" } });
  buf.set(carol.secretKey);
  const fC1 = await fetch1(buf, chatW("to carol", carol));
  has(fC1, { _tag: "ChatMessageReceived", body: { text: "to carol" } });
});

it("runs Outbox lifecycle/upgrades, Inspector redaction, and NostrConnect policy/URI/e2e", async () => {
  const txtOp = (
    c: string,
    o?: { clientId?: L.ClientId; sentAt?: L.UnixSeconds },
  ): L.OutboxOperation => ({
    _tag: "chat.text",
    draft: new L.TextMessageDraft({
      to: bPk,
      content: L.MessageText.make(c),
      ...o,
    }),
  });
  const mkStore = (l: Layer.Layer<L.OutboxStore> = L.OutboxStore.inMemory) =>
    Effect.runSync(L.OutboxStore.pipe(Effect.provide(l)));
  const runOb = <A>(
    id: L.LinkstrIdentityService,
    s: L.OutboxStoreService,
    tr: Layer.Layer<L.NostrTransport>,
    p: Effect.Effect<A, never, L.Outbox>,
  ) => runOk(tr, p, { id, outboxStore: Layer.succeed(L.OutboxStore, s) });
  const pub: Array<I.SignedWrapEvent> = [];
  const store = mkStore();
  const okTr = T.stubWrapTransport(pub, () => true);
  const op1 = txtOp("hello", { clientId: cid, sentAt: now });
  const enq1 = Effect.gen(function* () {
    const ob = yield* L.Outbox;
    const receipt = yield* ob.enqueue(op1, L.OutboxRef.make("row-1"));
    return { receipt, result: yield* Stream.runHead(ob.results) };
  });
  const { receipt, result } = await runOb(alice, store, okTr, enq1);
  const term = Option.getOrThrow(result);
  assert(
    term._tag === "OutboxJobSucceeded" &&
      term.receipt instanceof L.ChatMessageReceipt,
  );
  is(term.receipt.rumorId, receipt.rumorId);
  is(L.outboxRumorId(op1, aPk), receipt.rumorId);
  const bW = pub.find((w) => T.recipientOf(w) === bPk)!;
  is(ok(Del.unwrapToRumor(bW, bob.secretKey)).id, receipt.rumorId);
  const rep = Effect.gen(function* () {
    const ob = yield* L.Outbox;
    const r = yield* Stream.runHead(ob.results);
    yield* ob.ack(receipt.jobId);
    return r;
  });
  is(
    Option.getOrThrow(await runOb(alice, store, okTr, rep)).jobId,
    receipt.jobId,
  );
  is(pub.length, 2);
  eq(await Effect.runPromise(store.loadAll), []);
  const noRes = Effect.flatMap(L.Outbox, (o) =>
    Stream.runHead(o.results).pipe(Effect.timeout(80), Effect.option),
  );
  is(Option.isNone(await runOb(alice, store, okTr, noRes)), true);
  const s2 = mkStore();
  const rej = T.stubWrapTransport([], () => false);
  const enq2 = Effect.flatMap(L.Outbox, (o) =>
    o.enqueue(txtOp("x"), L.OutboxRef.make("row-2")),
  );
  const stranded = await runOb(alice, s2, rej, enq2);
  const head = Effect.flatMap(L.Outbox, (o) => Stream.runHead(o.results));
  const idFail = await runOb(bob, s2, rej, head);
  has(Option.getOrThrow(idFail), {
    _tag: "OutboxJobFailed",
    jobId: stranded.jobId,
    ref: "row-2",
    reason: "identity-changed",
  });
  const key = "test.outbox";
  const dlv = (s: string) =>
    new L.WrapDelivery({
      wrapId: L.WrapId.make(s.repeat(32)),
      acceptedBy: [rA],
      rejectedBy: [],
    });
  const peerR = {
    rumorId: rootId,
    clientId: cid,
    sentAt: now,
    selfCopy: dlv("cd"),
    recipientCopy: dlv("ef"),
  };
  const wireC = {
    clientId: cid,
    sentAt: now,
    selfCopy: { wrapId: "cd".repeat(32), acceptedBy: [rA], rejectedBy: [] },
    recipientCopy: {
      wrapId: "ef".repeat(32),
      acceptedBy: [rA],
      rejectedBy: [],
    },
  };
  const mkJob = (
    id: string,
    op = op1,
    state: L.OutboxJobState = { _tag: "queued" },
  ) =>
    new L.StoredOutboxJob({
      jobId: L.OutboxJobId.make(id),
      ref: L.OutboxRef.make(`ref-${id}`),
      operation: op,
      pubkey: aPk,
      enqueuedAt: now,
      state,
    });
  const st = T.stubStorage();
  const stL = L.OutboxStore.fromStringStorage(st, key);
  Effect.runSync(mkStore(stL).insert(mkJob("job-1")));
  Effect.runSync(mkStore(stL).insert(mkJob("job-2")));
  const pArr = S.decodeUnknownSync(S.Array(S.Unknown))(
    JSON.parse(st.map.get(key) ?? "[]"),
  );
  assert(Predicate.isObject(pArr[0]));
  const leg = {
    ...pArr[0],
    jobId: "leg",
    operation: { _tag: "paymentTelemetry", draft: {} },
  };
  st.map.set(
    key,
    JSON.stringify([
      pArr[0],
      leg,
      { jobId: "b", operation: { _tag: "u" } },
      null,
      pArr[1],
    ]),
  );
  eq(
    Effect.runSync(mkStore(stL).loadAll).map((j) => j.jobId),
    ["job-1", "job-2"],
  );
  const chkUpg = (
    op: L.OutboxOperation,
    rcpt: L.OutboxReceipt,
    legacy?: Record<string, unknown>,
  ) => {
    const s = T.stubStorage();
    const l = L.OutboxStore.fromStringStorage(s, key);
    const res = new L.OutboxJobSucceeded({
      jobId: L.OutboxJobId.make("job"),
      ref: L.OutboxRef.make("ref-job"),
      receipt: rcpt,
    });
    Effect.runSync(
      mkStore(l).insert(
        mkJob("job", op, { _tag: "awaiting-ack", result: res }),
      ),
    );
    const load1 = () => {
      const [j] = Effect.runSync(mkStore(l).loadAll);
      assert(
        j?.state._tag === "awaiting-ack" &&
          j.state.result instanceof L.OutboxJobSucceeded,
      );
      return j.state.result.receipt;
    };
    eq(load1(), rcpt);
    if (!legacy) return;
    const [row] = JSON.parse(s.map.get(key) ?? "[]");
    row.state.result.receipt = legacy;
    s.map.set(key, JSON.stringify([row]));
    eq(load1(), rcpt);
  };
  const edD = new L.EditMessageDraft({
    ...base,
    editOf: replyId,
    content: L.MessageText.make("ed"),
  });
  const dlD = new L.DeleteMessageDraft({
    ...base,
    deleteOf: replyId,
    deleteOfKind: "text",
  });
  const rxD = new L.ReactionDraft({
    ...base,
    target: replyId,
    targetKind: "text",
    targetAuthor: bPk,
    emoji: L.Emoji.make("👍"),
  });
  chkUpg(op1, new L.ChatMessageReceipt(peerR), { messageId: rootId, ...wireC });
  const edR = new L.MessageEditReceipt({ ...peerR, editOf: replyId });
  chkUpg({ _tag: "chat.edit", draft: edD }, edR, {
    messageId: rootId,
    editOf: replyId,
    ...wireC,
  });
  const dlR = new L.MessageDeletionReceipt({ ...peerR, deleteOf: replyId });
  chkUpg({ _tag: "chat.delete", draft: dlD }, dlR);
  chkUpg({ _tag: "reaction", draft: rxD }, new L.ReactionReceipt(peerR), {
    reactionId: rootId,
    ...wireC,
  });
  const amD = new L.AppMessageDraft({
    to: cPk,
    app: L.AppNamespace.make("em-test"),
    content: JSON.stringify({ type: "LockedToken", token }),
  });
  const sendIn = <I extends L.LinkstrServices, Sv, A, E>(
    tag: Context.Service<I, Sv>,
    fn: (s: Sv) => Effect.Effect<A, E>,
  ) => sendW(tag, fn, bob, alice).then((r) => r.toW);
  const imgInD = new L.ImageMessageDraft({ ...base, to: aPk, image });
  const tokInD = new L.TokenMessageDraft({
    ...base,
    to: aPk,
    sentAt: U(now + 1),
    token: L.CashuTokenText.make(token),
  });
  const amInD = new L.AppMessageDraft({
    ...amD,
    to: aPk,
    clientId: cid,
    sentAt: U(now + 2),
  });
  const imgIn = await sendIn(L.Chat, (c) => c.sendImage(imgInD));
  const tokIn = await sendIn(L.Chat, (c) => c.sendToken(tokInD));
  const amIn = await sendIn(L.AppMessages, (m) => m.send(amInD));
  const chkIns = async (
    wrap: I.SignedWrapEvent,
    op: L.OutboxOperation,
    forb: ReadonlyArray<string>,
    exp: ReadonlyArray<string>,
  ) => {
    const tr = Layer.succeed(L.NostrTransport, {
      publish: (rs) => Effect.succeed(okPub(rs)),
      subscribe: (_r, fs, onE) =>
        Effect.sync(
          () => void (fs.some((f) => f.kinds?.includes(1059)) && onE(wrap)),
        ).pipe(Effect.andThen(Effect.never)),
      fetch: () => Effect.succeed([wrap]),
    });
    const out: Array<L.InspectorEvent> = [];
    await runOk(
      tr,
      Effect.gen(function* () {
        yield* tapStream((yield* L.Inspector).events, out);
        yield* (yield* L.Outbox).enqueue(op, L.OutboxRef.make("em-1"));
        const ib = yield* L.WrapInbox;
        yield* Stream.runHead((yield* ib.open({})).events);
        yield* ib.fetchWrapEvent(wrap.id);
        const done = () =>
          ["outbox.job", "inbox.fetchWrapEvent"].every((n) =>
            out.some((e) => lbl(e).includes(n)),
          );
        yield* T.eventually(done);
      }),
      { inspect: true },
    );
    expectNoSecrets(out, [alice, bob], forb);
    for (const l of exp) expect(out.map(lbl)).toContain(l);
  };
  const opImg: L.OutboxOperation = {
    _tag: "chat.image",
    draft: new L.ImageMessageDraft({ to: cPk, image }),
  };
  const opTok: L.OutboxOperation = {
    _tag: "chat.token",
    draft: new L.TokenMessageDraft({
      to: cPk,
      token: L.CashuTokenText.make(token),
    }),
  };
  await chkIns(
    imgIn,
    opImg,
    [image.key, image.nonce],
    [
      "OperationSucceeded:chat.sendImage",
      "InboxRouted",
      "PlainOperationSucceeded:inbox.fetchWrapEvent",
    ],
  );
  await chkIns(
    tokIn,
    opTok,
    [token],
    ["OperationSucceeded:chat.sendToken", "InboxRouted"],
  );
  await chkIns(
    amIn,
    { _tag: "appMessage", draft: amD },
    ["LockedToken", token],
    ["OperationSucceeded:appMessages.send", "InboxRouted"],
  );
  const SITE = "https://site.test";
  const u1 = `nostrconnect://${bPk}?relay=${encodeURIComponent(rA)}&relay=${encodeURIComponent(rB)}&secret=s3cret&perms=${encodeURIComponent("sign_event:24139, nip44_encrypt")}&name=${encodeURIComponent("PEAU·RLA")}&url=${encodeURIComponent(SITE)}&image=${encodeURIComponent(`${SITE}/logo.png`)}`;
  const expReq = new L.NostrConnectRequest({
    clientPubkey: bPk,
    relays: [rA, rB],
    secret: "s3cret",
    perms: ["sign_event:24139", "nip44_encrypt"],
    name: "PEAU·RLA",
    url: SITE,
    image: `${SITE}/logo.png`,
  });
  eq(L.parseNostrConnectUri(u1), expReq);
  const devApp = "Platit prosím";
  const devAuth = L.deviceAuthorizationTemplate({ device: cPk, app: devApp });
  const devEv = mkEv(devAuth.kind, devAuth.tags, devAuth.content);
  has(L.verifyDeviceAuthorization(JSON.stringify(devEv)), {
    author: aPk,
    device: cPk,
    app: devApp,
    createdAt: now,
  });
  const badDev = [
    { ...devEv, sig: "00".repeat(64) },
    mkEv(devAuth.kind, devAuth.tags, "x"),
    "not json",
  ];
  for (const bad of badDev) is(L.verifyDeviceAuthorization(bad), null);
  const site = T.makeIdentity();
  const siteKey = getConversationKey(site.secretKey, aPk);
  const mkNcSign = (tpl: object, author = site) => {
    const pt = JSON.stringify({
      id: "s1",
      method: "sign_event",
      params: [JSON.stringify(tpl)],
    });
    const ct = encrypt(pt, getConversationKey(author.secretKey, aPk));
    return mkEv(24133, [["p", aPk]], ct, nowSec(), author);
  };
  const runNc = (
    req: L.NostrConnectRequest,
    evs: ReadonlyArray<NT.Event>,
    inspect = false,
  ) => {
    const ls: Array<(e: NT.Event) => void> = [];
    const tr = Layer.succeed(L.NostrTransport, {
      publish: (rs, ev) =>
        Effect.sync(() => {
          if (decrypt(ev.content, siteKey).includes(req.secret))
            evs.forEach((e) => ls.forEach((l) => l(e)));
          return okPub(rs);
        }),
      subscribe: (_r, _f, onE, o) =>
        Effect.sync(() => void (ls.push(onE), o?.onEose?.())).pipe(
          Effect.andThen(Effect.never),
        ),
      fetch: () => Effect.succeed([]),
    });
    const out: Array<L.InspectorEvent> = [];
    return runOk(
      tr,
      Effect.gen(function* () {
        yield* tapStream((yield* L.Inspector).events, out);
        const exit = yield* Effect.exit((yield* L.NostrConnect).login(req));
        yield* Effect.sleep("20 millis");
        return { exit, out };
      }),
      { inspect },
    );
  };
  const ncReq = (
    perms: ReadonlyArray<string>,
    url: string | null,
    name: string | null,
    secret = "sec",
  ) =>
    new L.NostrConnectRequest({
      clientPubkey: site.pubkey,
      relays: [rA],
      secret,
      perms,
      name,
      url,
      image: null,
    });
  const loginTpl = () => authTemplate({ audience: SITE, nonce: createNonce() });
  const vSign = mkNcSign(loginTpl());
  const lSec = "nostr-connect-login-secret";
  const lEvs = [
    mkNcSign(loginTpl(), T.makeIdentity()),
    mkEv(24133, [["p", aPk]], "Zm9v?iv=YmFy", nowSec(), site),
    { ...vSign, sig: "0".repeat(128) },
    vSign,
  ];
  const lRes = await runNc(
    ncReq([LINKAUTH_PERMISSION], `${SITE}/login`, null, lSec),
    lEvs,
    true,
  );
  assert(Exit.isSuccess(lRes.exit));
  is(lRes.exit.value.signedKind, 24139);
  expectNoSecrets(lRes.out, [alice, site], [lSec]);
  expect(lRes.out.map(lbl)).toContain(
    "PlainOperationSucceeded:nostrConnect.login",
  );
  is(lRes.out.filter((e) => e._tag === "WirePlainPublished").length, 2);
  const nip98Tpl = {
    kind: 27235,
    content: "",
    tags: [
      ["u", "https://npub.linky.fit/api/wallet"],
      ["method", "POST"],
    ],
  };
  const [LP, DP] = [LINKAUTH_PERMISSION, L.DEVICE_AUTHORIZATION_PERMISSION];
  const oApp = L.deviceAuthorizationTemplate({ device: cPk, app: "Other" });
  const badC = { ...devAuth, content: "pay me" };
  const badT = { ...devAuth, tags: [...devAuth.tags, ["u", "x"]] };
  const refusals: Array<
    [string[], string | null, string | null, object, string]
  > = [
    [["sign_event"], SITE, null, loginTpl(), "sign_event:24139"],
    [["sign_event:27235"], SITE, null, loginTpl(), "sign_event:24139"],
    [[LP], null, null, loginTpl(), "needs the site's url"],
    [[LP], "https://evil.test", null, loginTpl(), "invalid login template"],
    [
      ["sign_event:27235"],
      "https://npub.linky.fit",
      null,
      nip98Tpl,
      "kind 27235",
    ],
    [["sign_event"], null, devApp, devAuth, "was not requested"],
    [[DP], null, devApp, oApp, "does not match"],
    [[DP], null, devApp, badC, "invalid device authorization"],
    [[DP], null, devApp, badT, "invalid device authorization"],
  ];
  for (const [perms, url, name, tpl, reason] of refusals) {
    const r = await runNc(ncReq(perms, url, name), [mkNcSign(tpl)]);
    assert(Exit.isFailure(r.exit));
    const err = Option.getOrThrow(Cause.findErrorOption(r.exit.cause));
    assert(err._tag === "NostrConnectRequestRefused");
    expect(err.reason).toContain(reason);
  }
  const busL = new Set<{
    filters: ReadonlyArray<NT.Filter>;
    onEvent: (e: NT.Event) => void;
  }>();
  const matches = (f: NT.Filter, e: NT.Event) =>
    (f.kinds?.includes(e.kind) ?? true) &&
    (f.authors?.includes(e.pubkey) ?? true) &&
    (f["#p"]?.some((p) => e.tags.some((t) => t[0] === "p" && t[1] === p)) ??
      true);
  const bus = Layer.succeed(L.NostrTransport, {
    publish: (rs, ev) =>
      Effect.sync(
        () => (
          busL.forEach(
            (l) => l.filters.some((f) => matches(f, ev)) && l.onEvent(ev),
          ),
          okPub(rs)
        ),
      ),
    subscribe: (_r, filters, onEvent, o) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const l = { filters, onEvent };
          busL.add(l);
          o?.onEose?.();
          return l;
        }),
        (l) => Effect.sync(() => busL.delete(l)),
      ).pipe(Effect.andThen(Effect.never), Effect.scoped),
    fetch: () => Effect.succeed([]),
  });
  const cliD = new L.NostrConnectClientDraft({
    relays: [rA],
    perms: [DP],
    name: devApp,
    url: "https://platitprosim.cz",
  });
  const e2e = await runOk(
    bus,
    Effect.gen(function* () {
      const sess = yield* (yield* L.NostrConnectClient).open(cliD);
      const login = yield* Effect.forkChild(
        (yield* L.NostrConnect).login(L.parseNostrConnectUri(sess.uri)!),
      );
      is(yield* sess.connected, aPk);
      return {
        signed: yield* sess.signEvent(devAuth),
        receipt: yield* Fiber.join(login),
      };
    }),
  );
  is(e2e.receipt.authorizedDevice, cPk);
  has(L.verifyDeviceAuthorization(JSON.stringify(e2e.signed)), {
    author: aPk,
    device: cPk,
    app: devApp,
  });
});

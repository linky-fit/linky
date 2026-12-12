import * as Dom from "@linky-fit/domain";
import * as Id from "@linky-fit/identity";
import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import * as Sync from "@linky-fit/linksync";
import * as Evolu from "@linky-fit/linksync/evolu";
import { useHydrated, useLiveValue } from "@linky-fit/linksync/react";
import * as OT from "@linky-fit/onchain-transfer";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  Cause,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Result,
  Schema,
  Stream,
  Struct,
} from "effect";
import * as React from "react";
import type { AppConfig } from "./config";
import * as T from "./domain";
import { nowSeconds } from "./utils/time";
type Pk = LS.Pubkey;
type Rl = LS.RelayUrl;
type Tid = Dom.OnchainTransferId;
type Tx = T.OperatorTransfer;
type Mint = LSH.MintUrl;
type Inv = LSH.Bolt11Invoice;
type OpId = LSH.OperationId;
type Txs = Sync.OnchainTransfersRepository;
type Tms = Sync.OnchainTransferMessagesRepository;
type Convs = Sync.ConversationsRepository;
type Settings = Sync.SettingsRepository;
type Res<A, E> = Promise<Result.Result<A, E>>;
interface Kv {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
}
const S = Schema;
const fm = Effect.flatMap;
const run = Effect.runPromise;
const ok = Result.succeed;
const err = Result.fail;
const tryE = <A, E>(e: Effect.Effect<A, E>) => run(Effect.result(e));
const warn = (l: string, e: unknown) =>
  console.warn(`[onchain-operator] ${l}`, e);
const addSub = <A>(set: Set<A>, x: A) => (set.add(x), () => void set.delete(x));
const isPk = S.is(LS.Pubkey);
const isDir = S.is(OT.OnchainTransferDirection);
const isClosed = S.is(S.Literals(T.closedByHandOutcomes));
const decOp = S.decodeUnknownOption(LSH.OperationId);
const exclusive = () => {
  let q = Promise.resolve();
  const noop = () => undefined;
  return <A>(task: () => Promise<A>): Promise<A> => {
    const next = q.then(task);
    q = next.then(noop, noop);
    return next;
  };
};
export interface Account {
  recoverySeed: string;
  secretKey: LS.NostrSecretKey;
  pubkey: Pk;
  npub: string;
  appMnemonic: string;
  cashuSeed: LSH.Bip39Seed;
}
const mkAcc = (
  a: string,
  sk: LS.NostrSecretKey,
  mn: string,
  cs: LSH.Bip39Seed,
): Account => {
  const pk = LS.derivePubkey(sk);
  return {
    recoverySeed: a,
    secretKey: sk,
    pubkey: pk,
    npub: LS.encodeNpub(pk),
    appMnemonic: mn,
    cashuSeed: cs,
  };
};
const ACC_KEY = "linky.onchainOperator.account";
const AccStruct = S.Struct({
  recoverySeed: S.String,
  nsec: S.String,
  appMnemonic: S.String,
  cashuSeedHex: S.String,
});
const StoredAcc = S.fromJsonString(AccStruct);
const decAcc = S.decodeUnknownOption(StoredAcc);
const decSeed = S.decodeUnknownOption(LSH.Bip39Seed);
export const looksLikeRecoverySeed = Id.looksLikeSlip39Share;
const deriveAccount = (seed: string) => {
  const bad = () => Effect.fail("invalid" as const);
  return Effect.gen(function* () {
    const share = yield* Id.parseSlip39Share(seed);
    const ms = yield* Id.recoverMasterSecretFromSlip39Share(share);
    const prov = Layer.provide(
      Id.IdentityProvider.layer,
      Layer.succeed(Id.MasterSecretProvider, ms),
    );
    const id = yield* Effect.provide(Id.IdentityProvider, prov);
    const [mn] = yield* Id.deriveOwnerMnemonicsFromMasterSecret(ms, [
      { role: "meta", index: yield* Id.parseOwnerLaneIndex(0) },
    ]);
    if (!mn || !Sync.appOwnerFromMnemonic(mn)) return yield* bad();
    const cs = LSH.Bip39Seed.make(yield* id.cashuWalletSeed);
    return mkAcc(share, id.nostrSigningKey, mn, cs);
  }).pipe(
    Effect.catchTags({
      IdentityDerivationError: bad,
      IdentityProviderError: bad,
    }),
  );
};
const loadStoredAccount = (kv: Evolu.KeyValueStorage): Account | null => {
  const s = decAcc(kv.getItem(ACC_KEY));
  if (Option.isNone(s)) return null;
  const { recoverySeed, nsec, appMnemonic, cashuSeedHex } = s.value;
  const sk = LS.decodeNsec(nsec);
  const cs = decSeed(hexToBytes(cashuSeedHex));
  return sk && Option.isSome(cs)
    ? mkAcc(recoverySeed, sk, appMnemonic, cs.value)
    : null;
};
const storeAccount = (kv: Evolu.KeyValueStorage, a: Account) => {
  const raw = {
    recoverySeed: a.recoverySeed,
    nsec: LS.encodeNsec(a.secretKey),
    appMnemonic: a.appMnemonic,
    cashuSeedHex: bytesToHex(a.cashuSeed),
  };
  kv.setItem(ACC_KEY, S.encodeSync(StoredAcc)(raw));
};
const whenHydrated = async (store: Sync.LinkyStore) => {
  let stop = () => {};
  await new Promise<void>((res) => {
    stop = store.subscribeHydration(res);
    void run(store.hydrated).then((h) => h && res());
  });
  stop();
};
const toTransfer = (r: Sync.OnchainTransferRecord): Tx | null => {
  if (r.role !== "operator" || !isPk(r.peerPubkey) || !isDir(r.direction))
    return null;
  const refund = r.refundAddress
    ? { to: "address" as const, address: r.refundAddress }
    : r.refundToSender
      ? { to: "sender" as const }
      : null;
  return {
    id: r.id,
    createdAtSec: r.createdAtSec,
    user: r.peerPubkey,
    direction: r.direction,
    amount: r.amount,
    feeBasisPoints: r.feeBasisPoints,
    payoutAddress: r.payoutAddress,
    refund,
    userPaymentRequest: r.userPaymentRequest,
    operatorPaymentRequest: r.operatorPaymentRequest,
    depositAddress: r.depositAddress,
    addressIndex: r.addressIndex,
    ecashSendId: Option.getOrNull(decOp(r.ecashSendId)),
    update: OT.decodeTransferUpdateColumn(r.updateJson),
    userCancelledAtSec: r.cancelledAtSec,
    closedByHand: isClosed(r.closedByHand) ? r.closedByHand : null,
    isTest: r.isTest === true,
  };
};
const readTransfers = (repo: Txs) =>
  Effect.map(repo.all, (rows) => rows.flatMap((r) => toTransfer(r) ?? []));
export const readTransfer = (repo: Txs, id: Tid) =>
  Effect.map(
    readTransfers(repo),
    (all) => all.find((t) => t.id === id) ?? null,
  );
const insertRequest = (
  repo: Txs,
  q: OT.OnchainTransferRequest,
  peerPubkey: Pk,
  createdAtSec: number,
  fallback: number,
) =>
  repo.insertIfAbsent({
    id: q.transferId,
    createdAtSec,
    role: "operator",
    peerPubkey,
    direction: q.direction,
    amount: q.amount ?? fallback,
    feeBasisPoints: q.feeBasisPoints,
    ...(q.payoutAddress ? { payoutAddress: q.payoutAddress } : {}),
    ...(q.refund?.to === "address"
      ? { refundAddress: q.refund.address }
      : q.refund?.to === "sender"
        ? { refundToSender: true }
        : {}),
    ...(q.paymentRequest ? { userPaymentRequest: q.paymentRequest } : {}),
  });
interface AccFields {
  operatorPaymentRequest?: string;
  depositAddress?: string;
  addressIndex?: number;
}
const saveUpdate = (
  repo: Txs,
  u: OT.OnchainTransferUpdate,
  acc: AccFields = {},
) =>
  repo.update(u.transferId, {
    updateJson: OT.encodeTransferUpdateColumn(u),
    ...acc,
  });
const logTransferMessage = (
  repo: Tms,
  ev: LS.AppMessageReceived,
  transferId: Tid | null,
) => {
  if (!ev.content) return Effect.void;
  const row = {
    id: Dom.onchainTransferMessageIdFor(ev.messageId),
    rumorId: ev.messageId,
    peerPubkey: ev.from,
    ...(transferId ? { transferId } : {}),
    content: ev.content,
    sentAtSec: ev.sentAt,
  };
  return Effect.asVoid(repo.insertIfAbsent(row));
};
const readTransferLog = (repo: Tms) =>
  Effect.map(repo.all, (rows) =>
    rows
      .flatMap(({ rumorId, peerPubkey, transferId, content, sentAtSec }) =>
        rumorId && isPk(peerPubkey) && content !== null && sentAtSec !== null
          ? [{ rumorId, from: peerPubkey, transferId, content, sentAtSec }]
          : [],
      )
      .sort((a, b) => a.sentAtSec - b.sentAtSec),
  );
// Users are not contacts; the id only anchors their direct conversation.
const cidFor = (p: Pk) =>
  Dom.createIdFromString<"Contact">(`onchain-operator/user/${p}`);
const convIdFor = (p: Pk) => Dom.directConversationIdFor(cidFor(p));
const readChats = (conv: Convs, peers: readonly Pk[]) =>
  Effect.map(
    Effect.all([conv.messages.all, conv.all, conv.visibleSinceSec]),
    ([rows, convs, vis]) => {
      const writers = rows.flatMap((r) =>
        r.direction === "in" && isPk(r.pubkey) ? [r.pubkey] : [],
      );
      const byT = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
        (a.createdAtSec ?? 0) - (b.createdAtSec ?? 0) ||
        a.createdAt.localeCompare(b.createdAt);
      return [...new Set([...peers, ...writers])].map((peer) => {
        const id = convIdFor(peer);
        const messages = rows
          .filter((x) => x.conversationId === id)
          .sort(byT)
          .flatMap((r) => {
            const d =
              r.direction === "in" || r.direction === "out"
                ? r.direction
                : null;
            if (!d || r.content === null || r.createdAtSec === null) return [];
            const status: T.ChatMessageStatus =
              r.status === "pending" || r.status === "failed"
                ? r.status
                : "sent";
            const { id: mid, content: text, createdAtSec } = r;
            return [{ id: mid, direction: d, text, createdAtSec, status }];
          });
        const seen = Math.max(
          convs.find((r) => r.id === id)?.lastSeenAtSec ?? 0,
          vis ?? 0,
        );
        const unread = messages.some(
          (m) => m.direction === "in" && m.createdAtSec > seen,
        );
        return { peer, messages, unread };
      });
    },
  );
export type Chat = Effect.Success<ReturnType<typeof readChats>>[number];
const chatMsgOf = (ev: LS.WrapInboxEvent, op: Pk) => {
  const inc = ev._tag === "ChatMessageReceived";
  if ((!inc && ev._tag !== "OwnChatMessageConfirmed") || ev.editOf !== null)
    return null;
  const b = ev.body;
  const text =
    b._tag === "TextBody" ? b.text : b._tag === "TokenBody" ? b.token : null;
  if (text === null) return null;
  return {
    rumorId: ev.messageId,
    peer: inc ? ev.from : ev.to,
    direction: inc ? ("in" as const) : ("out" as const),
    text,
    createdAtSec: ev.sentAt,
    author: inc ? ev.from : op,
    clientId: ev.clientId,
  };
};
const storeChatMessage = (
  conv: Convs,
  m: NonNullable<ReturnType<typeof chatMsgOf>>,
  status: T.ChatMessageStatus = "sent",
) => {
  const row = {
    id: Sync.nostrMessageIdFor(m.rumorId),
    conversationId: convIdFor(m.peer),
    direction: m.direction,
    content: m.text,
    wrapId: `pending:${m.rumorId}`,
    rumorId: m.rumorId,
    pubkey: m.author,
    createdAtSec: m.createdAtSec,
    status,
    ...(m.clientId ? { clientId: m.clientId } : {}),
  };
  return fm(conv.ensureDirect(cidFor(m.peer)), () =>
    conv.messages.insertIfAbsent(row),
  );
};
const setChatStatus = (
  conv: Convs,
  match: { rumorId: LS.RumorId } | { clientId: LS.ClientId },
  status: T.ChatMessageStatus,
) =>
  fm(conv.messages.all, (rows) => {
    const byR = "rumorId" in match;
    const w: string = byR ? match.rumorId : match.clientId;
    const row = rows.find((c) => (byR ? c.rumorId : c.clientId) === w);
    if (!row || row.status === status || row.status === "sent")
      return Effect.void;
    return conv.messages
      .update(row.id, { status })
      .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
  });
const kP = (k: string) => `onchain-operator.${k}`;
const [KP, KD, KW, KI] = [
  kP("profile"),
  kP("description"),
  kP("watchers"),
  kP("picture"),
];
const ProfilePicture = S.String.pipe(
  S.check(S.isPattern(/^https:\/\/\S+$/u), S.isMaxLength(1000)),
);
const WatchersJson = S.fromJsonString(S.Array(LS.Pubkey));
const PosInt = S.Int.check(S.isGreaterThan(0));
const FeeBps = S.Int.check(S.isBetween({ minimum: 0, maximum: 10_000 }));
const ProfileJson = S.fromJsonString(
  S.Struct({
    name: S.optionalKey(S.String),
    xpub: S.String,
    feeBasisPoints: FeeBps,
    receiveFeeBasisPoints: S.optionalKey(FeeBps),
    paused: S.Boolean,
    amounts: S.NonEmptyArray(PosInt),
    maxReceiveAmount: S.optionalKey(PosInt),
    minReceiveAmount: S.optionalKey(PosInt),
    minClientVersion: S.optionalKey(OT.ClientVersion),
  }),
);
const decProf = S.decodeUnknownOption(ProfileJson);
const decWatch = S.decodeUnknownOption(WatchersJson);
const decPic = S.decodeUnknownOption(ProfilePicture);
const readProfile = (s: Settings): Effect.Effect<T.OperatorProfile | null> =>
  Effect.map(
    Effect.all([s.getRaw(KP), s.getRaw(KD), s.getRaw(KW), s.getRaw(KI)]),
    ([pr, d, w, pic]) =>
      Option.getOrNull(
        Option.map(decProf(pr), (st) => ({
          ...Struct.omit(st, ["feeBasisPoints"]),
          sendFeeBasisPoints: st.feeBasisPoints,
          receiveFeeBasisPoints: st.receiveFeeBasisPoints ?? st.feeBasisPoints,
          name: st.name ?? T.DEFAULT_OPERATOR_NAME,
          maxReceiveAmount:
            st.maxReceiveAmount ?? OT.DEFAULT_MAX_RECEIVE_AMOUNT,
          minReceiveAmount:
            st.minReceiveAmount ?? OT.DEFAULT_MIN_RECEIVE_AMOUNT,
          minClientVersion: st.minClientVersion ?? null,
          description: d ?? "",
          watchers: Option.getOrElse(decWatch(w), () => []),
          picture: Option.getOrNull(decPic(pic)),
        })),
      ),
  );
const saveOpt = (s: Settings, k: string, v: string) =>
  v ? s.setRaw(k, v) : s.removeRaw(k);
const saveProfile = (s: Settings, p: T.OperatorProfile) => {
  const raw = {
    name: p.name,
    xpub: p.xpub,
    feeBasisPoints: p.sendFeeBasisPoints,
    receiveFeeBasisPoints: p.receiveFeeBasisPoints,
    paused: p.paused,
    amounts: p.amounts,
    maxReceiveAmount: p.maxReceiveAmount,
    minReceiveAmount: p.minReceiveAmount,
    ...(p.minClientVersion ? { minClientVersion: p.minClientVersion } : {}),
  };
  const w = p.watchers.length ? S.encodeSync(WatchersJson)(p.watchers) : "";
  return Effect.all(
    [
      s.setRaw(KP, S.encodeSync(ProfileJson)(raw)),
      saveOpt(s, KD, p.description),
      saveOpt(s, KW, w),
      saveOpt(s, KI, p.picture ?? ""),
    ],
    { discard: true },
  );
};
export interface ImageFile {
  bytes: Uint8Array;
  type: string;
}
const decUp = S.decodeUnknownSync(
  S.Struct({ sha256: S.String, url: ProfilePicture }),
);
export const uploadToBlossom = async (
  img: ImageFile,
  sk: LS.NostrSecretKey,
  url: string,
  fetchFn: typeof fetch,
) => {
  const hash = bytesToHex(sha256(img.bytes));
  const now = LS.UnixSeconds.make(nowSeconds());
  const auth = LS.makeBlossomUploadAuthHeader(
    { sha256: hash, serverDomain: new URL(url).hostname },
    sk,
    now,
  );
  const headers = {
    Authorization: auth,
    "Content-Type": img.type,
    "X-SHA-256": hash,
  };
  const body = new Blob([new Uint8Array(img.bytes)], { type: img.type });
  const res = await fetchFn(`${url}/upload`, { method: "PUT", headers, body });
  if (!res.ok) throw new Error(`upload failed: ${res.status}`);
  const up = decUp(await res.json());
  if (up.sha256.toLowerCase() !== hash)
    throw new Error("upload returned another blob");
  return up.url;
};
export type InboxHandler = (
  ev: LS.WrapInboxEvent,
  d: LS.InboxDelivery,
) => Promise<void> | void;
export type OutboxResultHandler = (
  res: LS.OutboxResult,
) => Promise<void> | void;
type NostrSvc =
  | LS.WrapInbox
  | LS.Outbox
  | LS.Profiles
  | LS.AppData
  | LS.PaymentNotices;
const decTok = S.decodeUnknownSync(
  S.Union([LS.CashuTokenText, LS.PaymentRequestPayloadText]),
);
const runAck = <E, R>(
  lbl: string,
  tasks: (() => Promise<void> | void)[],
  ack: Effect.Effect<void, E, R>,
) =>
  fm(
    Effect.promise(async () => {
      let allOk = true;
      for (const r of await Promise.allSettled(tasks.map(async (t) => t())))
        if (r.status === "rejected") {
          allOk = false;
          warn(lbl, r.reason);
        }
      return allOk;
    }),
    (allOk) => (allOk ? ack : Effect.void),
  );
const logDeath = (lbl: string) =>
  Effect.catchCause((c: Cause.Cause<unknown>) =>
    Effect.sync(() => {
      if (!Cause.hasInterruptsOnly(c)) warn(`${lbl} stopped`, Cause.pretty(c));
    }),
  );
const createNostr = (
  rt: ManagedRuntime.ManagedRuntime<NostrSvc, never>,
  pubkey: Pk,
  relays: readonly Rl[],
) => {
  const inbox = new Set<InboxHandler>();
  const outbox = new Set<{ pfx: string; h: OutboxResultHandler }>();
  const rp = <A, E>(e: Effect.Effect<A, E, NostrSvc>) => rt.runPromise(e);
  const enq = (op: LS.OutboxOperation, ref: string) =>
    rp(fm(LS.Outbox, (o) => o.enqueue(op, LS.OutboxRef.make(ref))));
  const tryPub = <E>(lbl: string, eff: Effect.Effect<unknown, E, NostrSvc>) =>
    rp(eff).then(
      () => true,
      (e: unknown) => (warn(lbl, e), false),
    );
  let started = false;
  return {
    pubkey,
    nprofile: LS.encodeNprofile(pubkey, relays),
    sendToken: (to: Pk, tok: string, ref: string, rr: readonly Rl[] = []) => {
      const ex = rr.length ? { recipientRelays: [...rr] } : {};
      const draft = new LS.TokenMessageDraft({ to, token: decTok(tok), ...ex });
      return enq({ _tag: "chat.token", draft }, ref);
    },
    sendText: (
      to: Pk,
      content: LS.MessageText,
      clientId: LS.ClientId,
      ref: string,
    ) => {
      const draft = new LS.TextMessageDraft({ to, content, clientId });
      return enq({ _tag: "chat.text", draft }, ref);
    },
    sendAppMessage: (draft: LS.AppMessageDraft, ref: string) =>
      enq({ _tag: "appMessage", draft }, ref),
    publishProfile: (p: { name: string; picture: string | null }) =>
      tryPub(
        "profile not published",
        Effect.gen(function* () {
          const ps = yield* LS.Profiles;
          const { profile } = yield* ps.fetchProfile(pubkey);
          const m = {
            ...profile?.metadata,
            name: p.name,
            picture: p.picture ?? undefined,
          };
          yield* ps.publishProfile(new LS.ProfileMetadata(m));
        }),
      ),
    fetchProfiles: (pks: readonly Pk[]) =>
      rp(fm(LS.Profiles, (p) => p.fetchProfiles(pks))).then((es) => {
        const m = new Map<Pk, LS.ProfileMetadata>();
        for (const e of es) if (e.profile) m.set(e.pubkey, e.profile.metadata);
        return m;
      }),
    publishAppData: (d: LS.AppDataDraft) =>
      tryPub(
        "app data not published",
        fm(LS.AppData, (a) => a.publish(d)),
      ),
    sendPaymentNotice: (to: Pk) => {
      const d = new LS.PaymentNoticeDraft({ to });
      return rp(fm(LS.PaymentNotices, (n) => n.send(d))).then(
        () => undefined,
        (e: unknown) => warn("payment notice not sent", e),
      );
    },
    onInboxEvent: (h: InboxHandler) => addSub(inbox, h),
    onOutboxResult: (pfx: string, h: OutboxResultHandler) =>
      addSub(outbox, { pfx, h }),
    start: () => {
      if (started) return;
      started = true;
      const inEff = Effect.gen(function* () {
        const since = LS.UnixSeconds.make(nowSeconds() - 604_800);
        const feed = yield* (yield* LS.WrapInbox).open({ since });
        yield* Stream.runForEach(feed.events, ({ event, delivery, ack }) =>
          runAck(
            "inbox handler failed",
            [...inbox].map((h) => () => h(event, delivery)),
            ack,
          ),
        );
      });
      const outEff = fm(LS.Outbox, (o) =>
        Stream.runForEach(o.results, (res) => {
          const ts = [...outbox]
            .filter((x) => res.ref.startsWith(x.pfx))
            .map((x) => () => x.h(res));
          return runAck("outbox result handler failed", ts, o.ack(res.jobId));
        }),
      );
      rt.runFork(Effect.scoped(inEff).pipe(logDeath("Nostr inbox")));
      rt.runFork(outEff.pipe(logDeath("Nostr outbox")));
    },
  };
};
type Nostr = ReturnType<typeof createNostr>;
export type TakeBackOutcome =
  | "returned"
  | "claimed"
  | "mintUnreachable"
  | "failed";
const isTransientRec = (e: LSH.ReceiveError) =>
  e._tag === "MintUnreachable" ||
  e._tag === "ReceiveDeferred" ||
  e._tag === "CounterLockTimeout";
const createWallet = (
  rt: ManagedRuntime.ManagedRuntime<LSH.LinkshuServices, never>,
  sk: LS.NostrSecretKey,
) => {
  const go = <A, E>(e: Effect.Effect<A, E, LSH.LinkshuServices>) =>
    rt.runPromise(Effect.result(e));
  const tok = <A, E>(
    fn: (t: Effect.Success<typeof LSH.Tokens>) => Effect.Effect<A, E>,
  ) => fm(LSH.Tokens, fn);
  const unlockingKey = LSH.P2pkUnlockingKey.make(bytesToHex(sk));
  return {
    receive: (text: string) => {
      const d = new LSH.ReceiveDraft({ text, automatic: true });
      return go(fm(LSH.Receive, (r) => r.receive(d, { unlockingKey })));
    },
    send: (mint: Mint, amt: number, forReq: boolean) => {
      const ex = forReq ? { includeRecipientFee: true } : {};
      const d = new LSH.SendDraft({
        mint,
        amount: LSH.Amount.make(amt),
        produceAs: "pending",
        ...ex,
      });
      return go(fm(LSH.Send, (s) => s.send(d)));
    },
    forgetSend: async (id: string) =>
      void (await go(tok((t) => t.forget(LSH.OperationId.make(id))))),
    balances: () => rt.runPromise(tok((t) => t.balances)),
    issuedTokens: async () =>
      (await rt.runPromise(tok((t) => t.transfers)))
        .filter((t) => t.kind === "send" && t.status === "issued")
        .sort((a, b) => b.createdAt - a.createdAt),
    checkClaims: async () =>
      void (await go(fm(LSH.Validation, (v) => v.checkIssued))),
    takeBack: async (id: OpId): Promise<TakeBackOutcome> => {
      const r = await go(tok((t) => t.returnToWallet(id)));
      if (Result.isSuccess(r)) return "returned";
      const tag = r.failure._tag;
      if (tag === "TokenAlreadySpent") return "claimed";
      if (tag === "MintUnreachable" || tag === "CounterLockTimeout")
        return "mintUnreachable";
      return (warn("token not taken back", tag), "failed");
    },
    priceMelt: (mint: Mint, invoice: Inv) => {
      const d = new LSH.MeltDraft({ mint, invoice });
      return go(fm(LSH.Melt, (m) => fm(m.quote(d), m.cost)));
    },
    melt: (c: LSH.MeltCost, invoice: Inv) => {
      const { mint, quoteId } = c.quote;
      const d = new LSH.MeltDraft({
        mint,
        invoice,
        quoteId,
        maxTotal: c.maxTotal,
      });
      return go(fm(LSH.Melt, (m) => m.melt(d)));
    },
    resumeMelts: () => rt.runPromise(fm(LSH.Melt, (m) => m.resumePending)),
  };
};
type Wallet = ReturnType<typeof createWallet>;
export type LightningFailure =
  | { reason: "lnurlFailed" | "mintRejected"; detail: string }
  | { reason: "invoiceExpired" | "quoteExpired" | "mintUnreachable" }
  | { reason: "insufficientFunds"; needed: number; available: number }
  | { reason: "paymentFailed"; detail: string | null };
interface LightningQuote {
  target: T.LightningTarget;
  invoice: Inv;
  cost: LSH.MeltCost;
}
type LnOut =
  | { status: "paid"; receipt: LSH.MeltReceipt }
  | { status: "pending" };
const meltFail = (e: LSH.MeltError): LightningFailure => {
  const t = e._tag;
  if (t === "InsufficientFunds")
    return {
      reason: "insufficientFunds",
      needed: e.required,
      available: e.available,
    };
  if (t === "QuoteExpired") return { reason: "quoteExpired" };
  if (t === "MintUnreachable" || t === "CounterLockTimeout")
    return { reason: "mintUnreachable" };
  if (t === "MintRejected") return { reason: "mintRejected", detail: e.detail };
  if (t === "PaymentFailed")
    return { reason: "paymentFailed", detail: e.detail };
  const max =
    "the melt would cost more than its maximum total; nothing was sent";
  return {
    reason: "paymentFailed",
    detail: t === "MaxTotalExceeded" ? max : null,
  };
};
const defInv = async (t: string, a: number) =>
  (await LSH.fetchLnurlInvoiceForTarget(t, a)).pr;
export const createLightningPayments = (
  wallet: Pick<Wallet, "priceMelt" | "melt" | "resumeMelts">,
  fetchInv: (t: string, amt: number) => Promise<string> = defInv,
) => ({
  quote: async (
    target: T.LightningTarget,
    src: T.MintFunds,
    amt: number,
  ): Res<LightningQuote, LightningFailure> => {
    let invoice: Inv;
    if (target.kind === "invoice") {
      if (target.expiresAtSec <= nowSeconds())
        return err({ reason: "invoiceExpired" });
      invoice = target.invoice;
    } else {
      try {
        invoice = LSH.Bolt11Invoice.make(await fetchInv(target.target, amt));
      } catch (e) {
        return err({
          reason: "lnurlFailed",
          detail: e instanceof Error ? e.message : String(e),
        });
      }
    }
    const cost = await wallet.priceMelt(src.mint, invoice);
    if (Result.isFailure(cost)) return err(meltFail(cost.failure));
    const needed = cost.success.maxTotal;
    if (needed > src.sats)
      return err({ reason: "insufficientFunds", needed, available: src.sats });
    return ok({ target, invoice, cost: cost.success });
  },
  pay: async (q: LightningQuote): Res<LnOut, LightningFailure> => {
    const r = await wallet.melt(q.cost, q.invoice);
    if (Result.isSuccess(r)) return ok({ status: "paid", receipt: r.success });
    return r.failure._tag === "PaymentPending"
      ? ok({ status: "pending" })
      : err(meltFail(r.failure));
  },
  resume: () =>
    wallet.resumeMelts().then(
      () => undefined,
      (e: unknown) => warn("pending payments not resumed", e),
    ),
});
const SEND_REF = "wallet-send:";
export type CashuSendFailure =
  | { reason: "nameNotFound" | "lookupFailed" | "notQueued" }
  | { reason: "sendFailed"; error: LSH.SendError["_tag"] };
const decNip05 = S.decodeUnknownOption(
  S.Struct({
    names: S.Record(S.String, S.String),
    relays: S.optionalKey(S.Record(S.String, S.Array(S.String))),
  }),
);
export const createCashuSends = (
  wallet: Pick<Wallet, "send" | "forgetSend" | "takeBack">,
  nostr: Pick<Nostr, "sendToken" | "onOutboxResult">,
  nip05Fetch: typeof fetch,
) => {
  nostr.onOutboxResult(SEND_REF, async (res) => {
    const id = LSH.OperationId.make(res.ref.slice(SEND_REF.length));
    if (res._tag === "OutboxJobSucceeded") await wallet.forgetSend(id);
    else if ((await wallet.takeBack(id)) === "mintUnreachable")
      throw new Error("Mint unreachable");
  });
  return {
    resolveName: async (
      name: string,
    ): Res<{ pubkey: Pk; relays: readonly Rl[] }, CashuSendFailure> => {
      const u = `https://${T.LINKY_NAME_DOMAIN}/.well-known/nostr.json?name=${encodeURIComponent(name)}`;
      try {
        const res = await nip05Fetch(u, {
          headers: { Accept: "application/json" },
        });
        const body = res.ok ? decNip05(await res.json()) : Option.none();
        if (Option.isNone(body)) return err({ reason: "lookupFailed" });
        const hex = body.value.names[name];
        const pubkey = hex ? LS.parsePubkey(hex) : null;
        if (!pubkey) return err({ reason: "nameNotFound" });
        const raw = body.value.relays?.[hex ?? ""] ?? [];
        return ok({ pubkey, relays: raw.filter(S.is(LS.RelayUrl)) });
      } catch (e) {
        return (
          warn("Linky name not looked up", e),
          err({ reason: "lookupFailed" })
        );
      }
    },
    send: async (
      to: { pubkey: Pk; relays: readonly Rl[] },
      src: T.MintFunds,
      amt: number,
    ): Res<void, CashuSendFailure> => {
      const sent = await wallet.send(src.mint, amt, false);
      if (Result.isFailure(sent))
        return err({ reason: "sendFailed", error: sent.failure._tag });
      const { operationId: op, tokenText } = sent.success;
      try {
        await nostr.sendToken(
          to.pubkey,
          tokenText,
          `${SEND_REF}${op}`,
          to.relays,
        );
        return ok(undefined);
      } catch (e) {
        warn("Cashu not queued", e);
        await wallet.takeBack(op);
        return err({ reason: "notQueued" });
      }
    },
  };
};
type SimpleReason =
  | "unknownTransfer"
  | "notAllowed"
  | "noProfile"
  | "invalidTxid"
  | "txUnavailable"
  | "addressUnchecked"
  | "txidReused"
  | "depositShort"
  | "inFlight"
  | "noTransport";
export type TransferActionFailure =
  | { reason: SimpleReason }
  | { reason: "txShort"; paid: number }
  | { reason: "takeBackFailed"; outcome: "mintUnreachable" | "failed" }
  | { reason: "sendFailed"; detail: string };
type ActionRes = Promise<TransferActionFailure | null>;
const fail = (reason: SimpleReason): TransferActionFailure => ({ reason });
const sendFail = (detail: string): TransferActionFailure => ({
  reason: "sendFailed",
  detail,
});
const EARLY_KEY = "onchain-operator.earlyEcash";
const decEarly = S.decodeUnknownOption(
  S.fromJsonString(S.Record(S.String, S.Number)),
);
const parseRef = (pfx: string, ref: string) => {
  const rest = ref.slice(pfx.length);
  const i = rest.indexOf(":");
  const transferId = rest.slice(0, i);
  const op = Option.getOrNull(decOp(rest.slice(i + 1)));
  return i > 0 && Dom.OnchainTransferId.is(transferId) && op
    ? { transferId, op }
    : null;
};
const cleanReason = (r: string): T.UpdateChanges => {
  const s = r.trim().slice(0, 500);
  return s ? { reason: s } : {};
};
export type TransferNostr = Pick<
  Nostr,
  | "nprofile"
  | "sendToken"
  | "sendAppMessage"
  | "sendPaymentNotice"
  | "onInboxEvent"
  | "onOutboxResult"
>;
export type TransferWallet = Pick<
  Wallet,
  "receive" | "send" | "forgetSend" | "takeBack"
>;
interface TransferDeps {
  transfers: Txs;
  transferMessages: Tms;
  nostr: TransferNostr;
  wallet: TransferWallet;
  esplora: OT.EsploraClient;
  config: { mintUrl: string; network: OT.BitcoinNetwork };
  loadProfile: () => Promise<T.OperatorProfile | null>;
  alertWatchers: (a: T.WatcherAlert) => Promise<void>;
  earlyKv: Kv;
  whenHydrated: () => Promise<void>;
}
export const createTransfers = (d: TransferDeps) => {
  const { transfers: txR, nostr, wallet, esplora: esp, config: cfg } = d;
  const hyd = d.whenHydrated;
  const serially = exclusive();
  const load = (id: Tid) => run(readTransfer(txR, id));
  const readEarly = (): Record<string, number> =>
    Option.getOrElse(
      decEarly(d.earlyKv.getItem(EARLY_KEY) ?? "{}"),
      () => ({}),
    );
  const earlyGet = (id: Tid) => readEarly()[id] ?? null;
  const earlySet = (id: Tid, sats: number | null) => {
    const m = { ...readEarly() };
    if (sats === null) delete m[id];
    else m[id] = sats;
    d.earlyKv.setItem(EARLY_KEY, JSON.stringify(m));
  };
  const withT = (id: Tid, fn: (t: Tx) => ActionRes): ActionRes =>
    serially(async () => {
      const t = await load(id);
      return t ? fn(t) : fail("unknownTransfer");
    });
  const move = async (
    t: Tx,
    st: OT.OperatorTransferStatus,
    ch: T.UpdateChanges = {},
    acc?: AccFields,
  ) => {
    const u = T.nextUpdate(t, st, ch);
    if (!u) return false;
    await run(saveUpdate(txR, u, acc));
    const draft = OT.onchainTransferChannel.draft(t.user, u);
    await nostr.sendAppMessage(draft, `transfer-update:${t.id}:${u.revision}`);
    return true;
  };
  const moveId = (
    id: Tid,
    st: OT.OperatorTransferStatus,
    ch: T.UpdateChanges = {},
  ) =>
    withT(id, async (t) =>
      (await move(t, st, ch)) ? null : fail("notAllowed"),
    );
  const settleEarly = async (id: Tid) => {
    const [sats, t] = [earlyGet(id), await load(id)];
    if (
      sats === null ||
      t?.direction !== "send" ||
      T.transferStatus(t) !== "accepted" ||
      sats < T.transferTerms(t).sendAmount ||
      !(await move(t, "fundsReceived", { receivedAmount: sats }))
    )
      return;
    earlySet(id, null);
    void d.alertWatchers({ _tag: "payoutDue", transfer: t });
  };
  const acceptNow = async (t: Tx): ActionRes => {
    if (T.transferStatus(t) !== null) return fail("notAllowed");
    let ch: T.UpdateChanges;
    let acc: AccFields;
    if (t.direction === "send") {
      const pr = LSH.encodeNostrPaymentRequest({
        amount: T.transferTerms(t).sendAmount,
        mintUrls: [cfg.mintUrl],
        recipientNprofile: nostr.nprofile,
        requestId: LSH.PaymentRequestId.make(t.id),
      });
      ch = { paymentRequest: pr };
      acc = { operatorPaymentRequest: pr };
    } else {
      const p = await d.loadProfile();
      const xpub = p ? OT.parseDepositXpub(p.xpub, cfg.network) : null;
      if (!xpub) return fail("noProfile");
      const at = (index: number) =>
        OT.deriveDepositAddress({ xpub, index, network: cfg.network });
      const all = await run(readTransfers(txR));
      const scan = await tryE(T.depositAddressIndexFor(t.user, all, at, esp));
      if (Result.isFailure(scan) || scan.success === null)
        return fail("addressUnchecked");
      const depositAddress = at(scan.success);
      ch = { depositAddress };
      acc = { depositAddress, addressIndex: scan.success };
    }
    if (!(await move(t, "accepted", ch, acc))) return fail("notAllowed");
    if (t.direction === "send") await settleEarly(t.id);
    return null;
  };
  const onRequest = async (
    req: OT.OnchainTransferRequest,
    from: Pk,
    sentAt: number,
  ) => {
    const p = await d.loadProfile();
    const min = p?.minReceiveAmount ?? OT.DEFAULT_MIN_RECEIVE_AMOUNT;
    const ins = await run(insertRequest(txR, req, from, sentAt, min));
    const t = await load(req.transferId);
    if (!t || t.user !== from || t.update !== null) return;
    const reason =
      t.direction === "send"
        ? null
        : T.requestDenyReason(req, p, cfg.network, cfg.mintUrl);
    if (reason !== null) return void (await move(t, "denied", { reason }));
    const f = await acceptNow(t);
    if (!f) return;
    warn(`${t.direction} not accepted`, f);
    if (t.direction === "receive" && ins)
      void d.alertWatchers({ _tag: "requested", transfer: t });
  };
  const onCancel = async (
    c: OT.OnchainTransferCancel,
    from: Pk,
    sentAt: number,
  ) => {
    const t = await load(c.transferId);
    if (!t || t.user !== from) return;
    const s = T.transferStatus(t);
    if (t.userCancelledAtSec === null) {
      await run(txR.update(t.id, { cancelledAtSec: sentAt }));
      if (s && s !== "accepted" && !OT.isTerminalStatus(s) && !t.closedByHand)
        void d.alertWatchers({ _tag: "cancelledAfterFunds", transfer: t });
    }
    if (!s || s === "accepted")
      await move(t, "cancelled", { reason: "Cancelled by the user." });
  };
  nostr.onInboxEvent(async (ev) => {
    if (
      ev._tag === "AppMessageReceived" &&
      ev.app === OT.onchainTransferChannel.app
    ) {
      const msg = Option.getOrNull(OT.onchainTransferChannel.decode(ev));
      await hyd();
      await run(
        logTransferMessage(d.transferMessages, ev, msg?.transferId ?? null),
      );
      if (!msg || msg.type === "update") return;
      return serially(() =>
        msg.type === "request"
          ? onRequest(msg, ev.from, ev.sentAt)
          : onCancel(msg, ev.from, ev.sentAt),
      );
    }
    if (ev._tag !== "ChatMessageReceived" || ev.editOf !== null) return;
    const b = ev.body;
    const text =
      b._tag === "TokenBody" ? b.token : b._tag === "TextBody" ? b.text : null;
    const c = text ? T.messageContent(text) : null;
    if (!text || c?._tag !== "ecash") return;
    await hyd();
    const rec = await wallet.receive(text);
    if (Result.isFailure(rec)) {
      if (isTransientRec(rec.failure)) throw rec.failure;
      return;
    }
    const id = c.requestId;
    if (
      !T.isTransferEcash(rec.success, cfg.mintUrl) ||
      !id ||
      !Dom.OnchainTransferId.is(id)
    )
      return;
    await serially(async () => {
      const t = await load(id);
      const st = t ? T.transferStatus(t) : null;
      if ((t && t.direction !== "send") || (st && st !== "accepted")) return;
      earlySet(id, (earlyGet(id) ?? 0) + rec.success.amount);
      await settleEarly(id);
    });
  });
  const finishEcash = async (id: Tid, op: OpId, deliver: boolean) => {
    const t = await load(id);
    if (t?.ecashSendId !== op) return null;
    if (deliver)
      await (t.direction === "receive"
        ? move(t, "completed")
        : move(t, "refunded", { refundAmount: T.ecashRefundAmount(t) }));
    await run(txR.update(id, { ecashSendId: null }));
    return t;
  };
  const dispatchEcash = (id: Tid, dir: Tx["direction"]) =>
    withT(id, async (t) => {
      if (
        t.direction !== dir ||
        T.transferStatus(t) !== "fundsReceived" ||
        t.closedByHand
      )
        return fail("notAllowed");
      if (t.ecashSendId) return fail("inFlight");
      let [to, relays, amt]: [Pk, readonly Rl[], number] = [
        t.user,
        [],
        T.ecashRefundAmount(t),
      ];
      const forReq = dir === "receive";
      if (forReq) {
        if ((t.update?.receivedAmount ?? 0) < T.transferTerms(t).sendAmount)
          return fail("depositShort");
        const pr = t.userPaymentRequest
          ? LSH.decodePaymentRequest(t.userPaymentRequest)
          : null;
        const tr = pr?.transports.find((c) => c.type === "nostr");
        const dest = tr ? LS.decodeNprofile(tr.target) : null;
        if (!dest) return fail("noTransport");
        [to, relays, amt] = [
          dest.pubkey,
          dest.relays,
          T.transferTerms(t).amount,
        ];
      }
      const mint = LSH.parseMintUrl(cfg.mintUrl);
      if (!mint) return sendFail("InvalidMint");
      const sent = await wallet.send(mint, amt, forReq);
      if (Result.isFailure(sent)) return sendFail(sent.failure._tag);
      const r = sent.success;
      const saved = await tryE(
        txR.update(t.id, { ecashSendId: r.operationId }),
      );
      if (Result.isFailure(saved))
        return (
          await wallet.takeBack(r.operationId),
          sendFail(saved.failure._tag)
        );
      const reqId = LSH.PaymentRequestId.make(t.id);
      const pl = { id: reqId, mint: r.mint, unit: r.unit, proofs: r.proofs };
      const msg = forReq ? LSH.encodePaymentRequestPayload(pl) : r.tokenText;
      const ref = `${forReq ? "transfer-payout:" : "transfer-refund:"}${t.id}:${r.operationId}`;
      try {
        await nostr.sendToken(to, msg, ref, relays);
        return null;
      } catch (e) {
        warn("ecash not queued", e);
        if ((await wallet.takeBack(r.operationId)) === "returned")
          await finishEcash(t.id, r.operationId, false);
        return sendFail("NotQueued");
      }
    });
  for (const pfx of ["transfer-payout:", "transfer-refund:"])
    nostr.onOutboxResult(pfx, async (res) => {
      const s = parseRef(pfx, res.ref);
      if (!s) return;
      if (res._tag === "OutboxJobFailed") {
        const out = await wallet.takeBack(s.op);
        if (out === "mintUnreachable") throw new Error("Mint unreachable");
        await hyd();
        if (out !== "failed")
          await serially(() =>
            finishEcash(s.transferId, s.op, out === "claimed"),
          );
        return;
      }
      await wallet.forgetSend(s.op);
      await hyd();
      const del = await serially(() => finishEcash(s.transferId, s.op, true));
      if (del) await nostr.sendPaymentNotice(del.user);
    });
  let checking: Promise<void> | null = null;
  const runCheckDeposits = async () => {
    await hyd();
    const all = await run(readTransfers(txR));
    const shared = T.sharedDepositAddresses(all);
    const watched = all.filter((t) => {
      const s = T.transferStatus(t);
      const okA = Boolean(t.depositAddress && !shared.has(t.depositAddress));
      return (
        t.direction === "receive" &&
        okA &&
        !t.closedByHand &&
        (s === "accepted" || s === "fundsSeen")
      );
    });
    if (!watched.length) return;
    const p = await d.loadProfile();
    const lim = p && {
      minReceiveAmount: p.minReceiveAmount,
      maxReceiveAmount: p.maxReceiveAmount,
    };
    const tip = await tryE(esp.tipHeight());
    if (Result.isFailure(tip))
      return void warn("tip height unavailable", tip.failure);
    for (const t of watched) {
      const address = t.depositAddress;
      if (!address || (!lim && T.isAnyAmountReceive(t))) continue;
      const txs = await tryE(esp.addressTransactions(address));
      if (Result.isFailure(txs)) {
        warn("deposit unavailable", txs.failure);
        continue;
      }
      const ds = OT.depositStatus({
        address,
        transactions: txs.success,
        tipHeight: tip.success,
      });
      const prog = T.depositProgress(t, ds, lim);
      if (!prog) continue;
      const { status, ...ch } = prog;
      const moved = (await moveId(t.id, status, ch)) === null;
      const reqC = OT.REQUIRED_CONFIRMATIONS;
      const confirmed =
        prog.confirmations === reqC && (t.update?.confirmations ?? 0) < reqC;
      if (moved && (status === "fundsReceived" || confirmed))
        void d.alertWatchers({
          _tag: "ecashDue",
          transfer: t,
          receivedAmount: prog.receivedAmount,
        });
    }
  };
  const confirmTx = async (
    id: Tid,
    text: string,
    dir: Tx["direction"],
  ): ActionRes => {
    const txid = text.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/u.test(txid)) return fail("invalidTxid");
    const t = await load(id);
    if (!t) return fail("unknownTransfer");
    const isSend = dir === "send";
    if (
      t.direction !== dir ||
      (isSend && (!t.payoutAddress || T.transferStatus(t) !== "fundsReceived"))
    )
      return fail("notAllowed");
    const tx = await tryE(esp.transaction(txid));
    if (Result.isFailure(tx)) return fail("txUnavailable");
    let ch: T.UpdateChanges;
    if (isSend) {
      const paid = OT.paysAddress(tx.success, t.payoutAddress ?? "");
      if (paid < T.transferTerms(t).amount) return { reason: "txShort", paid };
      ch = { txid };
    } else {
      const deps =
        !t.depositAddress || t.refund?.to === "address"
          ? ok([])
          : await tryE(esp.addressTransactions(t.depositAddress));
      if (Result.isFailure(deps)) return fail("txUnavailable");
      const amt = T.refundPaid(t, tx.success, deps.success);
      ch = { refundTxid: txid, ...(amt ? { refundAmount: amt } : {}) };
    }
    return withT(id, async (cur) => {
      if (cur.ecashSendId) return fail("inFlight");
      if (T.isTxidOfAnotherTransfer(await run(readTransfers(txR)), id, txid))
        return fail("txidReused");
      return (await move(cur, isSend ? "completed" : "refunded", ch))
        ? null
        : fail("notAllowed");
    });
  };
  return {
    accept: (id: Tid) => withT(id, acceptNow),
    deny: (id: Tid, r: string) => moveId(id, "denied", cleanReason(r)),
    cancel: (id: Tid, r: string) => moveId(id, "cancelled", cleanReason(r)),
    confirmPayout: (id: Tid, text: string) => confirmTx(id, text, "send"),
    confirmRefund: (id: Tid, text: string) => confirmTx(id, text, "receive"),
    sendEcash: (id: Tid) => dispatchEcash(id, "receive"),
    refundEcash: (id: Tid) => dispatchEcash(id, "send"),
    takeBackEcash: (id: Tid) =>
      withT(id, async (t) => {
        if (!t.ecashSendId) return fail("notAllowed");
        const outcome = await wallet.takeBack(t.ecashSendId);
        if (outcome === "mintUnreachable" || outcome === "failed")
          return { reason: "takeBackFailed", outcome };
        return (
          await finishEcash(id, t.ecashSendId, outcome === "claimed"),
          null
        );
      }),
    checkDeposits: () =>
      (checking ??= runCheckDeposits().finally(() => (checking = null))),
    earlyEcash: earlyGet,
    closeByHand: (id: Tid, closedByHand: T.ClosedByHand | null) =>
      withT(id, async (t) =>
        t.ecashSendId
          ? fail("inFlight")
          : (await run(txR.update(id, { closedByHand })), null),
      ),
    markTest: (id: Tid, isTest: boolean) => {
      const m = isTest ? true : null;
      return withT(
        id,
        async () => (await run(txR.update(id, { isTest: m })), null),
      );
    },
  };
};
interface ServicePorts {
  outboxStore: Layer.Layer<LS.OutboxStore>;
  inboxCursorStore: Layer.Layer<LS.InboxCursorStore>;
  keyValueStore: Layer.Layer<LSH.KeyValueStore>;
  fetch: typeof fetch;
  onFocus: (fn: () => void) => () => void;
}
const nonBlank = (s: string | undefined) => (s?.trim() ? s.trim() : null);
const createAppServices = (
  account: Account,
  store: Sync.LinkyStore,
  config: AppConfig,
  plat: DevicePlatform,
) => {
  const [ports, kv] = [plat.servicePorts(account), plat.kv];
  const settings = Sync.makeSettingsRepository(store);
  const wRepo = Sync.makeWalletRepository(store);
  const conv = Sync.makeConversationsRepository(store);
  const txR = Sync.makeOnchainTransfersRepository(store);
  const msgR = Sync.makeOnchainTransferMessagesRepository(store);
  const hyd = () => whenHydrated(store);
  const transport = LS.makeNostrTransportSimplePool({
    allowInsecureLocalhost: config.allowInsecureLocalhostRelays,
  });
  const linkstr = ManagedRuntime.make(
    LS.linkstrServices({
      secretKey: account.secretKey,
      readRelays: config.nostrRelays,
      writeRelays: config.nostrRelays,
      transport,
      outboxStore: ports.outboxStore,
      inboxCursorStore: ports.inboxCursorStore,
    }),
  );
  const linkshu = ManagedRuntime.make(
    LSH.linkshuServices({
      bip39Seed: account.cashuSeed,
      keyValueStore: ports.keyValueStore,
      proofStore: wRepo.proofStore,
      operationStore: wRepo.operationStore,
    }).pipe(Layer.provideMerge(LSH.Inspector.disabled)),
  );
  const nostr = createNostr(linkstr, account.pubkey, config.nostrRelays);
  const wallet = createWallet(linkshu, account.secretKey);
  const lightning = createLightningPayments(wallet);
  const cashuSends = createCashuSends(wallet, nostr, ports.fetch);
  const loadProfile = () => run(readProfile(settings));
  const peerMap = new Map<
    Pk,
    { name: string | null; picture: string | null }
  >();
  const peerReq = new Set<Pk>();
  const peerSubs = new Set<() => void>();
  const batch: Pk[] = [];
  const peerProfiles = {
    get: (pk: Pk) => peerMap.get(pk),
    subscribe: (fn: () => void) => addSub(peerSubs, fn),
    request: (pk: Pk) => {
      if (peerReq.has(pk)) return;
      peerReq.add(pk);
      if (batch.push(pk) > 1) return;
      queueMicrotask(() => {
        const pks = batch.splice(0);
        void nostr.fetchProfiles(pks).then(
          (f) => {
            for (const k of pks) {
              const m = f.get(k);
              const name = nonBlank(m?.displayName) ?? nonBlank(m?.name);
              peerMap.set(k, { name, picture: nonBlank(m?.picture) });
            }
            for (const fn of peerSubs) fn();
          },
          (e: unknown) => {
            warn("profiles not fetched", e);
            for (const k of pks) peerReq.delete(k);
          },
        );
      });
    },
  };
  const alertWatchers = async (alert: T.WatcherAlert) => {
    const user = alert._tag === "message" ? alert.from : alert.transfer.user;
    const watchers = (await loadProfile())?.watchers ?? [];
    if (watchers.includes(user)) return;
    const text = LS.MessageText.make(
      T.watcherAlertText(alert, LS.encodeNpub(user)),
    );
    await Promise.all(
      watchers.map((w) => {
        const cid = LS.ClientId.make(Dom.createId());
        return nostr
          .sendText(w, text, cid, `watcher:${cid}`)
          .catch((e: unknown) => warn("watcher not alerted", e));
      }),
    );
  };
  const chatSerial = exclusive();
  const CHAT_REF = "chat:";
  nostr.onInboxEvent(async (ev) => {
    const msg = chatMsgOf(ev, nostr.pubkey);
    if (!msg) return;
    await hyd();
    await chatSerial(async () => {
      const stored = await run(storeChatMessage(conv, msg));
      if (stored && msg.direction === "in") {
        // Never quote ecash: whoever reads a token can spend it.
        if (T.messageContent(msg.text)._tag === "text")
          void alertWatchers({
            _tag: "message",
            from: msg.peer,
            text: msg.text,
          });
      } else if (!stored && msg.direction === "out") {
        await run(setChatStatus(conv, { rumorId: msg.rumorId }, "sent"));
      }
    });
  });
  nostr.onOutboxResult(CHAT_REF, async (res) => {
    await hyd();
    const isOk = res._tag === "OutboxJobSucceeded";
    const match = isOk
      ? { rumorId: res.receipt.rumorId }
      : { clientId: LS.ClientId.make(res.ref.slice(CHAT_REF.length)) };
    await chatSerial(() =>
      run(setChatStatus(conv, match, isOk ? "sent" : "failed")),
    );
  });
  const chats = {
    send: (to: Pk, text: string) =>
      chatSerial(async () => {
        const content = LS.MessageText.make(text.trim());
        const clientId = LS.ClientId.make(Dom.createId());
        const ref = `${CHAT_REF}${clientId}`;
        const r = await nostr.sendText(to, content, clientId, ref);
        const rec = {
          rumorId: r.rumorId,
          peer: to,
          direction: "out" as const,
          text: content,
          createdAtSec: r.sentAt,
          author: nostr.pubkey,
          clientId,
        };
        await run(storeChatMessage(conv, rec, "pending")).catch((e: unknown) =>
          warn("chat message not stored", e),
        );
      }),
    markSeen: (peer: Pk, atSec: number) => {
      const m = () =>
        conv
          .markSeen(convIdFor(peer), atSec)
          .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
      return chatSerial(() => run(fm(conv.ensureDirect(cidFor(peer)), m)));
    },
  };
  const esplora = OT.makeEsploraClient({
    baseUrl: config.esploraUrl,
    fetch: ports.fetch,
  });
  const onchainWallet = {
    balance: async () => {
      const p = await loadProfile();
      const xpub = p ? OT.parseDepositXpub(p.xpub, config.network) : null;
      if (!xpub) return null;
      const network = config.network;
      const at = (chain: 0 | 1, index: number) =>
        OT.deriveAccountAddress({ xpub, chain, index, network });
      const from = T.nextAddressIndex(await run(readTransfers(txR)));
      return run(T.scanOnchainWallet(at, from, esplora));
    },
  };
  const transfers = createTransfers({
    transfers: txR,
    transferMessages: msgR,
    nostr,
    wallet,
    esplora,
    config,
    loadProfile,
    alertWatchers,
    earlyKv: kv,
    whenHydrated: hyd,
  });
  const publishProfile = async (p: T.OperatorProfile) => {
    const cfg = OT.onchainConfigDraft(T.onchainConfigOf(p, config));
    return (
      await Promise.all([nostr.publishAppData(cfg), nostr.publishProfile(p)])
    ).every(Boolean);
  };
  const saveAndPublish = async (p: T.OperatorProfile) => (
    await run(saveProfile(settings, p)),
    publishProfile(p)
  );
  let started = false;
  const stops: (() => void)[] = [];
  const allTx = readTransfers(txR);
  const subBoth = (fn: () => void) => {
    const [a, b] = [txR.subscribe(fn), conv.subscribe(fn)];
    return () => (a(), b());
  };
  const lv = <A>(
    all: Effect.Effect<A>,
    subscribe: (f: () => void) => () => void,
  ) => ({ all, subscribe });
  const chatsAll = fm(allTx, (l) =>
    readChats(
      conv,
      l.map((t) => t.user),
    ),
  );
  return {
    account,
    config,
    store,
    wallet,
    lightning,
    onchainWallet,
    cashuSends,
    chats,
    transfers,
    peerProfiles,
    profile: {
      save: async (ed: T.EditedProfile) =>
        saveAndPublish({
          ...ed,
          picture: (await loadProfile())?.picture ?? null,
        }),
      setPicture: async (img: ImageFile | null) => {
        const { secretKey: sk } = account;
        const { blossomServerUrl: bu } = config;
        const picture = img
          ? await uploadToBlossom(img, sk, bu, ports.fetch)
          : null;
        const saved = await loadProfile();
        if (!saved) throw new Error("no profile saved yet");
        return saveAndPublish({ ...saved, picture });
      },
    },
    live: {
      transfers: lv(allTx, txR.subscribe),
      chats: lv(chatsAll, subBoth),
      profile: lv(readProfile(settings), settings.subscribe),
      balances: lv(Effect.promise(wallet.balances), wRepo.subscribe),
      transferLog: lv(readTransferLog(msgR), msgR.subscribe),
      issuedTokens: lv(Effect.promise(wallet.issuedTokens), wRepo.subscribe),
    },
    start: () => {
      if (started) return;
      started = true;
      nostr.start();
      void hyd().then(async () => {
        const p = await loadProfile();
        if (p) void publishProfile(p);
        await lightning.resume();
      });
      const check = () => void transfers.checkDeposits();
      check();
      const timer = setInterval(check, 20_000);
      stops.push(() => clearInterval(timer), ports.onFocus(check));
    },
    dispose: async () => {
      for (const stop of stops.splice(0)) stop();
      await Promise.all([linkstr.dispose(), linkshu.dispose()]);
    },
  };
};
type Session =
  | { _tag: "SignedOut" | "Opening" }
  | { _tag: "Failed"; reason: Evolu.EvoluOpenFailureReason }
  | { _tag: "SignedIn"; services: ReturnType<typeof createAppServices> };
interface DevicePlatform {
  kv: Evolu.KeyValueStorage;
  openStore: (a: Account) => Promise<Sync.LinkyStore>;
  servicePorts: (a: Account) => ServicePorts;
  reload: () => void;
  resetDevice: () => void;
}
export const createDevice = (config: AppConfig, platform: DevicePlatform) => {
  let session: Session = { _tag: "SignedOut" };
  const subs = new Set<() => void>();
  const setSession = (next: Session) => {
    session = next;
    for (const fn of subs) fn();
  };
  const open = async (account: Account) => {
    setSession({ _tag: "Opening" });
    try {
      const store = await platform.openStore(account);
      const services = createAppServices(account, store, config, platform);
      services.start();
      setSession({ _tag: "SignedIn", services });
    } catch (e) {
      setSession({ _tag: "Failed", reason: Evolu.classifyEvoluOpenError(e) });
      throw e;
    }
  };
  const stored = loadStoredAccount(platform.kv);
  if (stored)
    void open(stored).catch((e: unknown) =>
      warn("could not open local database", e),
    );
  return {
    session: () => session,
    subscribe: (fn: () => void) => addSub(subs, fn),
    restoreAccount: async (seed: string) => {
      const d = await tryE(deriveAccount(seed));
      if (Result.isFailure(d)) return err(d.failure);
      const a = d.success;
      const old = loadStoredAccount(platform.kv);
      if (old && old.npub !== a.npub) {
        if (session._tag === "SignedIn") await session.services.dispose();
        const kvs = platform.servicePorts(a).keyValueStore;
        const wipe = fm(LSH.Restore, (r) => r.wipeSeedBoundState);
        await LSH.runLinkshu(
          { bip39Seed: a.cashuSeed, keyValueStore: kvs },
          wipe,
        );
      }
      storeAccount(platform.kv, a);
      Evolu.markAwaitingFirstHydration(platform.kv, a.appMnemonic);
      if (session._tag === "SignedOut") await open(a);
      // Evolu opens once per page, so another account opens after a reload.
      else platform.reload();
      return Result.void;
    },
    reload: platform.reload,
    resetDevice: platform.resetDevice,
  };
};
type Device = ReturnType<typeof createDevice>;
export const DeviceContext = React.createContext<Device | null>(null);
export const useDevice = (): Device => {
  const d = React.useContext(DeviceContext);
  if (!d) throw new Error("useDevice needs a DeviceProvider");
  return d;
};
export const useSession = () => {
  const d = useDevice();
  return React.useSyncExternalStore(d.subscribe, d.session);
};
export const useAppServices = () => {
  const s = useSession();
  if (s._tag !== "SignedIn")
    throw new Error("useAppServices needs a signed-in session");
  return s.services;
};
const useLive = () => useAppServices().live;
export const useAccountHydrated = () => useHydrated(useAppServices().store);
export const useTransfers = () => useLiveValue(useLive().transfers, null);
export const useChats = () => useLiveValue(useLive().chats, null);
export const useTransferLog = () => useLiveValue(useLive().transferLog, null);
export const useProfile = () => useLiveValue(useLive().profile, undefined);
export const useWalletBalance = () => useLiveValue(useLive().balances, null);
export const useIssuedTokens = () => useLiveValue(useLive().issuedTokens, null);
export const usePeerProfile = (pk: Pk) => {
  const { peerProfiles: pp } = useAppServices();
  React.useEffect(() => pp.request(pk), [pp, pk]);
  const p = React.useSyncExternalStore(pp.subscribe, () => pp.get(pk));
  return { name: p?.name ?? T.shortNpub(pk), picture: p?.picture ?? undefined };
};

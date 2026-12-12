import * as LS from "@linky-fit/linkshu";
import * as LN from "@linky-fit/linkstr";
import * as SY from "@linky-fit/linksync";
import * as EV from "@linky-fit/linksync/evolu";
import { useHydrated, useLiveValue } from "@linky-fit/linksync/react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as Ef from "effect";
import * as React from "react";
import type { AppConfig } from "./config";
import * as D from "./model";
import { nowSeconds } from "./utils/time";

const { Effect, Layer, ManagedRuntime, Result, Scope, Stream } = Ef;
const { fail, succeed: ok, isFailure: isErr, isSuccess: isOk } = Result;
const run = Effect.runPromise;
const warn = (m: string) => (e: unknown) => console.warn(`[fazole] ${m}`, e);
const makeTimer = () => {
  let id: ReturnType<typeof setTimeout> | null = null;
  return {
    on: () => id !== null,
    clear: () => {
      if (id !== null) clearTimeout(id);
      id = null;
    },
    set: (ms: number, fn: () => void) => {
      id ??= setTimeout(() => {
        id = null;
        fn();
      }, ms);
    },
  };
};
const exclusive = () => {
  let q: Promise<void> = Promise.resolve();
  return <A>(task: () => Promise<A>): Promise<A> => {
    const next = q.then(task);
    q = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
};
const serialQueue = (label: string) => {
  const exec = exclusive();
  const w = warn(`${label} failed`);
  return <A>(task: () => Promise<A>): Promise<A | undefined> =>
    exec(task).catch((e: unknown) => (w(e), undefined));
};
export const makeLinkstrRuntime = (
  secretKey: LN.NostrSecretKey,
  relays: readonly LN.RelayUrl[],
  allowInsecureLocalhost: boolean,
  outboxStore: Ef.Layer.Layer<LN.OutboxStore>,
  transport?: Ef.Layer.Layer<LN.NostrTransport>,
  inboxCursorStore?: Ef.Layer.Layer<LN.InboxCursorStore>,
) =>
  ManagedRuntime.make(
    LN.linkstrServices({
      secretKey,
      readRelays: relays,
      writeRelays: relays,
      transport:
        transport ??
        LN.makeNostrTransportSimplePool({ allowInsecureLocalhost }),
      outboxStore,
      inboxCursorStore: inboxCursorStore ?? LN.InboxCursorStore.inMemory,
    }),
  );
export const makeLinkshuRuntime = (
  bip39Seed: LS.Bip39Seed,
  wallet: SY.WalletRepository,
  keyValueStore?: Ef.Layer.Layer<LS.KeyValueStore>,
) =>
  ManagedRuntime.make(
    LS.linkshuServices({
      bip39Seed,
      keyValueStore,
      proofStore: wallet.proofStore,
      operationStore: wallet.operationStore,
    }).pipe(Layer.provideMerge(LS.Inspector.disabled)),
  );
export interface ImageFile {
  bytes: Uint8Array;
  type: string;
}
const UploadRes = Ef.Schema.Struct({
  sha256: Ef.Schema.String,
  url: D.ShopPicture,
});
const uploadToBlossom = async (
  img: ImageFile,
  sk: LN.NostrSecretKey,
  url: string,
) => {
  const hash = bytesToHex(sha256(img.bytes));
  const auth = LN.makeBlossomUploadAuthHeader(
    { sha256: hash, serverDomain: new URL(url).hostname },
    sk,
    LN.UnixSeconds.make(nowSeconds()),
  );
  const headers = {
    Authorization: auth,
    "Content-Type": img.type,
    "X-SHA-256": hash,
  };
  const body = new Blob([new Uint8Array(img.bytes)], { type: img.type });
  const res = await fetch(`${url}/upload`, { method: "PUT", headers, body });
  if (!res.ok) throw new Error(`upload failed: ${res.status}`);
  const up = Ef.Schema.decodeUnknownSync(UploadRes)(await res.json());
  if (up.sha256.toLowerCase() !== hash)
    throw new Error("upload returned another blob");
  return up.url;
};
export interface ResolvedContact {
  pubkey: LN.Pubkey;
  address: string | null;
}
export type ContactFailure = "invalid" | "not-found" | "unreachable";
export const resolveContact = async (
  text: string,
  opts: { signal?: AbortSignal | undefined } = {},
): Promise<Ef.Result.Result<ResolvedContact, ContactFailure>> => {
  const inp = D.parseContactInput(text);
  if (!inp) return fail("invalid");
  if (inp.kind === "pubkey") return ok({ pubkey: inp.pubkey, address: null });
  const t = AbortSignal.timeout(8_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, t]) : t;
  let body: D.Nip05Document | null;
  try {
    const r = await fetch(D.nip05Url(inp), {
      headers: { Accept: "application/json" },
      signal,
    });
    body = r.ok ? D.readNip05Document(await r.json()) : null;
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    warn("contact lookup failed")(e);
    return fail("unreachable");
  }
  const pubkey = body ? D.readNip05Response(body, inp.name) : null;
  return pubkey ? ok({ pubkey, address: inp.address }) : fail("not-found");
};
export const createWallet = (
  runtime: ReturnType<typeof makeLinkshuRuntime>,
  secretKey: LN.NostrSecretKey,
  defer: <A>(work: Promise<A>) => Promise<A> = (w) => w,
) => {
  const runW = <Svc, A, E>(
    tag: Ef.Effect.Effect<Svc, never, LS.LinkshuServices>,
    fn: (s: Svc) => Ef.Effect.Effect<A, E, LS.LinkshuServices>,
  ) => runtime.runPromise(Effect.flatMap(tag, fn));
  const call = <Svc, A, E>(
    tag: Ef.Effect.Effect<Svc, never, LS.LinkshuServices>,
    fn: (s: Svc) => Ef.Effect.Effect<A, E, LS.LinkshuServices>,
  ) => defer(runtime.runPromise(Effect.result(Effect.flatMap(tag, fn))));
  const keyHex = bytesToHex(secretKey);
  const unlockingKey = LS.P2pkUnlockingKey.make(keyHex);
  const transfers = () => runW(LS.Tokens, (t) => t.transfers);
  const balances = () => runW(LS.Tokens, (t) => t.balances);
  const op = LS.OperationId.make;
  return {
    runtime,
    call,
    lockingKey: LS.QuoteLockingKey.make(keyHex),
    balances,
    receive: (text: string) => {
      const d = new LS.ReceiveDraft({ text, automatic: true });
      return call(LS.Receive, (r) => r.receive(d, { unlockingKey }));
    },
    isReceived: async (id: string) =>
      (await transfers()).some(
        (t) => t.id === id && t.kind === "receive" && t.status === "done",
      ),
    returnSend: async (id: string) => {
      const r = await call(LS.Tokens, (t) => t.returnToWallet(op(id)));
      if (isErr(r)) console.warn("[fazole] send not returned", r.failure._tag);
      return isOk(r);
    },
    forgetSend: async (id: string) => {
      await call(LS.Tokens, (t) => t.forget(op(id)));
    },
    pendingSends: async () =>
      (await transfers()).filter(
        (t) => t.kind === "send" && t.status === "pending",
      ),
    richestMint: async () => {
      const [top] = [...(await balances()).perMint].sort(
        (a, b) => b.amount - a.amount,
      );
      return top && top.amount > 0
        ? { mint: top.mint, sats: Number(top.amount) }
        : null;
    },
    inputFeePpk: async (mint: LS.MintUrl) => {
      const info = await call(LS.Mints, (m) => m.info(mint));
      return isOk(info) ? info.success.inputFeePpk : null;
    },
    availableProofCount: async (mint: LS.MintUrl) =>
      (await runW(LS.ProofStore, (s) => s.loadUnspent)).filter(
        (p) => p.mint === mint && p.unit === "sat" && p.state === "available",
      ).length,
  };
};
export type Wallet = ReturnType<typeof createWallet>;
interface PayerProfile {
  name: string | null;
  picture: string | null;
}
export type InboxHandler = (
  ev: LN.WrapInboxEvent,
  delivery: LN.InboxDelivery,
) => Promise<void> | void;
export type OutboxResultHandler = (
  res: LN.OutboxResult,
) => Promise<void> | void;
const logDeath = (label: string) =>
  Effect.catchCause((cause: Ef.Cause.Cause<unknown>) =>
    Effect.sync(
      () =>
        !Ef.Cause.hasInterruptsOnly(cause) &&
        console.warn(`[fazole] ${label} stopped`, Ef.Cause.pretty(cause)),
    ),
  );
export const createNostr = (
  runtime: ReturnType<typeof makeLinkstrRuntime>,
  pubkey: LN.Pubkey,
  relays: readonly LN.RelayUrl[],
  outboxStore: Ef.Layer.Layer<LN.OutboxStore>,
) => {
  const inbox = new Set<InboxHandler>();
  const outbox = new Set<{ refPrefix: string; handler: OutboxResultHandler }>();
  let started = false;
  const ask = <Svc, A, E>(
    tag: Ef.Effect.Effect<Svc, never, LN.LinkstrServices>,
    fn: (s: Svc) => Ef.Effect.Effect<A, E, LN.LinkstrServices>,
  ) => runtime.runPromise(Effect.flatMap(tag, fn));
  const enq = (
    payload: Parameters<Ef.Effect.Success<typeof LN.Outbox>["enqueue"]>[0],
    ref: string,
  ) => ask(LN.Outbox, (o) => o.enqueue(payload, LN.OutboxRef.make(ref)));
  const ackIf = (
    label: string,
    tasks: readonly (() => Promise<void> | void)[],
    ack: Ef.Effect.Effect<void, unknown>,
  ) =>
    Effect.flatMap(
      Effect.promise(async () => {
        let good = true;
        for (const o of await Promise.allSettled(tasks.map(async (f) => f())))
          if (o.status === "rejected") {
            good = false;
            console.warn(`[fazole] ${label}`, o.reason);
          }
        return good;
      }),
      (g) => (g ? ack : Effect.void),
    );
  const readInbox = Effect.scoped(
    Effect.gen(function* () {
      const since = LN.UnixSeconds.make(nowSeconds() - 3 * 86_400);
      const feed = yield* (yield* LN.WrapInbox).open({ since });
      yield* Stream.runForEach(feed.events, ({ event, delivery, ack }) => {
        const ts = [...inbox].map((h) => () => h(event, delivery));
        return ackIf("inbox handler failed", ts, ack);
      });
    }),
  );
  const consumeOutbox = Effect.flatMap(LN.Outbox, (o) =>
    Stream.runForEach(o.results, (res) => {
      const ts = [...outbox].flatMap(({ refPrefix, handler }) =>
        res.ref.startsWith(refPrefix) ? [() => handler(res)] : [],
      );
      return ackIf("outbox result handler failed", ts, o.ack(res.jobId));
    }),
  );
  return {
    pubkey,
    nprofile: LN.encodeNprofile(pubkey, relays),
    sendToken: (to: LN.Pubkey, token: string, ref: string) => {
      const draft = new LN.TokenMessageDraft({
        to,
        token: LN.CashuTokenText.make(token),
      });
      return enq({ _tag: "chat.token", draft }, ref);
    },
    sendText: (
      to: LN.Pubkey,
      content: LN.MessageText,
      clientId: LN.ClientId,
      ref: string,
    ) => {
      const draft = new LN.TextMessageDraft({ to, content, clientId });
      return enq({ _tag: "chat.text", draft }, ref);
    },
    sendPaymentNotice: (to: LN.Pubkey) =>
      ask(LN.PaymentNotices, (n) =>
        n.send(new LN.PaymentNoticeDraft({ to })),
      ).then(() => undefined, warn("payment notice not sent")),
    queuedRefs: (): Promise<ReadonlySet<string>> =>
      run(
        Effect.flatMap(LN.OutboxStore, (s) => s.loadAll).pipe(
          Effect.provide(outboxStore),
          Effect.map((jobs) => new Set(jobs.map((j) => j.ref))),
        ),
      ),
    fetchProfile: (peer: LN.Pubkey): Promise<PayerProfile | null> =>
      runtime
        .runPromise(
          Effect.flatMap(LN.Profiles, (p) => p.fetchProfile(peer)).pipe(
            Effect.timeout(Ef.Duration.seconds(8)),
          ),
        )
        .then(
          (r) => {
            const m = r.profile?.metadata;
            return m
              ? {
                  name: m.displayName || m.name || null,
                  picture: m.picture || null,
                }
              : null;
          },
          () => null,
        ),
    publishProfile: (p: { name: string | null; picture: string | null }) => {
      const meta = new LN.ProfileMetadata({
        ...(p.name !== null ? { name: p.name, displayName: p.name } : {}),
        ...(p.picture !== null ? { picture: p.picture } : {}),
      });
      return ask(LN.Profiles, (s) => s.publishProfile(meta)).then(
        () => undefined,
        warn("profile not published"),
      );
    },
    onInboxEvent: (h: InboxHandler) => (
      inbox.add(h),
      () => void inbox.delete(h)
    ),
    onOutboxResult: (refPrefix: string, handler: OutboxResultHandler) => {
      const e = { refPrefix, handler };
      outbox.add(e);
      return () => void outbox.delete(e);
    },
    start: () => {
      if (started) return;
      started = true;
      runtime.runFork(readInbox.pipe(logDeath("Nostr inbox")));
      runtime.runFork(consumeOutbox.pipe(logDeath("Nostr outbox")));
    },
  };
};
export type Nostr = ReturnType<typeof createNostr>;
type MonetaFailure = "unauthorized" | "unreachable" | "rejected";
export interface MonetaApi {
  accounts: (
    token: string,
  ) => Promise<Ef.Result.Result<readonly D.BankAccount[], MonetaFailure>>;
  transactions: (
    token: string,
    accountId: string,
    range: D.BankHistoryRange,
  ) => Promise<Ef.Result.Result<readonly D.BankTransfer[], MonetaFailure>>;
}
const createMonetaApi = (
  fetchFn: typeof fetch = fetch,
  base = "/api/moneta",
): MonetaApi => {
  const get = async (
    path: string,
    token: string,
    q: Record<string, string> = {},
  ): Promise<Ef.Result.Result<unknown, MonetaFailure>> => {
    const qs = new URLSearchParams(q).toString();
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    let res: Response;
    try {
      res = await fetchFn(`${base}/${path}${qs ? `?${qs}` : ""}`, {
        headers,
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      return fail("unreachable");
    }
    if (res.status === 401 || res.status === 403) return fail("unauthorized");
    if (res.status === 429 || res.status >= 500) return fail("unreachable");
    if (!res.ok) return fail("rejected");
    try {
      return ok(await res.json());
    } catch {
      return fail("rejected");
    }
  };
  return {
    accounts: async (tok) =>
      Result.map(await get("accounts", tok), D.readBankAccounts),
    transactions: async (tok, accId, range) => {
      const out: D.BankTransfer[] = [];
      const path = `accounts/${encodeURIComponent(accId)}/transactions`;
      for (let p = 0; p < 5; p++) {
        const res = await get(path, tok, {
          ...range,
          page: `${p}`,
          size: "100",
        });
        if (isErr(res)) return fail(res.failure);
        const r = D.readBankHistoryPage(res.success);
        out.push(...r.transfers);
        if (p + 1 >= r.pageCount) break;
      }
      return ok(out);
    },
  };
};
export type ConnectFailure =
  | "invalid-token"
  | "no-account"
  | "unauthorized"
  | "unreachable"
  | "account-not-visible";
export type BankWatchState = "watching" | "unreachable" | "unauthorized";
export const createBankPayments = (c: {
  ledger: D.Ledger;
  api: MonetaApi;
  connection: () => Promise<D.MonetaConnection | null>;
  saveConnection: (conn: D.MonetaConnection | null) => Promise<void>;
  shopIban: () => Promise<D.CzechIban | null>;
  pollMs?: number;
  backoffMs?: number;
}) => {
  const { ledger, api, connection, saveConnection, shopIban } = c;
  const pollMs = c.pollMs ?? 4_000;
  const backoffMs = c.backoffMs ?? 20_000;
  const watchers = new Map<string, Set<(s: BankWatchState) => void>>();
  const timer = makeTimer();
  let polling = false;
  let stopped = false;
  const report = (s: BankWatchState) =>
    watchers.forEach((set) => set.forEach((fn) => fn(s)));
  const lookOnce = async (): Promise<number | null> => {
    const cur = await connection();
    if (!cur) return (report("unauthorized"), null);
    const open = (
      await Promise.all([...watchers.keys()].map(ledger.payment))
    ).filter((p): p is D.Payment => p !== null && p.status !== "paid");
    if (!open.length) return pollMs;
    const min = Math.min(...open.map((p) => p.createdAtSec));
    const h = await api.transactions(
      cur.token,
      cur.accountId,
      D.bankHistoryRange(min, nowSeconds()),
    );
    if (isErr(h))
      return h.failure === "unauthorized"
        ? (report("unauthorized"), null)
        : (report("unreachable"), backoffMs);
    for (const p of open)
      if (D.bankTransferPaying(p, h.success))
        await ledger.completePayment(p, "bank");
    return (report("watching"), pollMs);
  };
  const poll = async () => {
    if (polling || stopped || !watchers.size) return;
    polling = true;
    let next: number | null = backoffMs;
    try {
      next = await lookOnce();
    } catch (e) {
      warn("bank history not read")(e);
      report("unreachable");
    } finally {
      polling = false;
    }
    if (next !== null && !stopped && watchers.size)
      timer.set(next, () => void poll());
  };
  return {
    connect: async (
      input: string,
    ): Promise<Ef.Result.Result<D.MonetaConnection, ConnectFailure>> => {
      const token = D.parseMonetaTokenInput(input);
      if (!token) return fail("invalid-token");
      const iban = await shopIban();
      if (!iban) return fail("no-account");
      const accs = await api.accounts(token);
      if (isErr(accs))
        return fail(
          accs.failure === "unauthorized" ? "unauthorized" : "unreachable",
        );
      const accountId = D.bankAccountIdFor(accs.success, iban);
      if (!accountId) return fail("account-not-visible");
      const conn: D.MonetaConnection = { token, accountId, iban };
      await saveConnection(conn);
      return ok(conn);
    },
    disconnect: () => saveConnection(null),
    watch: (id: string, onState: (s: BankWatchState) => void) => {
      const set = watchers.get(id) ?? new Set();
      set.add(onState);
      watchers.set(id, set);
      if (!timer.on()) void poll();
      return () => {
        set.delete(onState);
        if (!set.size) watchers.delete(id);
        if (!watchers.size) timer.clear();
      };
    },
    stop: () => {
      stopped = true;
      timer.clear();
      watchers.clear();
    },
  };
};
export type BitcoinRequestFailure =
  | { reason: "rate-unavailable" | "mint-unreachable" }
  | { reason: "below-minimum"; minimumCzk: D.CzkAmount };
export const createBitcoinPayments = (c: {
  ledger: D.Ledger;
  nostr: Nostr;
  wallet: Wallet;
  czkPerBtc: () => Promise<number | null>;
  mintUrl: () => Promise<string>;
  shopName: () => Promise<string | null>;
  whenHydrated: () => Promise<void>;
}) => {
  const { ledger, nostr, wallet, czkPerBtc, mintUrl, shopName, whenHydrated } =
    c;
  const { runtime, lockingKey } = wallet;
  let scope = Effect.runSync(Scope.make());
  const serially = serialQueue("bitcoin payments");
  const settling = exclusive();
  const retry = makeTimer();
  const reqs = new Map<string, Promise<BitcoinRequestFailure | null>>();
  const byQuote = async (qId: string) =>
    (await ledger.records()).payments.find((p) => p.bitcoin?.quoteId === qId) ??
    null;
  const inScope = <A, E>(
    fn: (
      t: Ef.Effect.Success<typeof LS.Topup>,
    ) => Ef.Effect.Effect<A, E, Ef.Scope.Scope>,
  ) =>
    runtime.runPromise(
      Effect.result(Scope.provide(Effect.flatMap(LS.Topup, fn), scope)),
    );
  const watch = (h: LS.TopupHandle) => {
    runtime.runPromise(Effect.result(h.result)).then(
      async (out) => {
        await whenHydrated();
        if (isOk(out))
          return settling(async () => {
            const p = await byQuote(out.success.quoteId);
            if (
              (p && (await ledger.completePayment(p, "lightning"))) ||
              (p?.status === "paid" && p.method === "lightning")
            )
              return;
            await ledger.recordReceipt({
              operationId: out.success.operationId,
              method: "lightning",
              sats: out.success.amount,
              paymentId: p?.id ?? null,
            });
          });
        const tag = out.failure._tag;
        if (tag === "QuoteExpired")
          await settling(async () => {
            const p = await byQuote(h.quote.quoteId);
            if (p?.status === "pending") await ledger.clearLightningQuote(p);
          });
        else if (tag === "MintUnreachable" || tag === "CounterLockTimeout")
          retry.set(30_000, () => void resume());
        else
          console.warn("[fazole] mint rejected a payment quote", out.failure);
      },
      () => undefined,
    );
  };
  const resume = async () => {
    await serially(async () => {
      await run(Scope.close(scope, Ef.Exit.void));
      scope = Effect.runSync(Scope.make());
      const res = await inScope((t) => t.resumePending({ lockingKey }));
      if (isOk(res)) res.success.forEach(watch);
    });
  };
  const startRequest = async (
    id: string,
  ): Promise<BitcoinRequestFailure | null> => {
    const p = await ledger.payment(id);
    if (!p || p.bitcoin?.quoteId) return null;
    const rate = await czkPerBtc();
    if (rate === null) return { reason: "rate-unavailable" };
    const mint = LS.parseMintUrl(await mintUrl());
    if (!mint) return { reason: "mint-unreachable" };
    const sats = D.czkToSats(p.amountCzk, rate);
    const min = D.minimumBitcoinSats(await wallet.inputFeePpk(mint));
    if (sats < min)
      return {
        reason: "below-minimum",
        minimumCzk: D.minimumCzkFor(min, rate),
      };
    const desc = await shopName();
    const started = await serially(async () => {
      const draft = new LS.TopupDraft({
        mint,
        amount: LS.Amount.make(sats),
        ...(desc ? { description: desc } : {}),
      });
      const topup = await inScope((t) => t.start(draft, { lockingKey }));
      if (isErr(topup)) return topup;
      const { quoteId, invoice } = topup.success.quote;
      await settling(async () => {
        const cur = await ledger.payment(p.id);
        if (!cur || cur.status === "paid") return;
        const paymentRequest = D.buildCashuRequest({
          sats,
          mintUrl: mint,
          deviceNprofile: nostr.nprofile,
          paymentId: p.id,
        });
        const leg = {
          sats,
          czkPerBtc: rate,
          mintUrl: mint,
          quoteId,
          invoice,
          paymentRequest,
        };
        await ledger.attachBitcoinLeg(cur, leg);
      });
      return topup;
    });
    if (!started || isErr(started)) {
      if (started && isErr(started))
        console.warn("[fazole] payment quote failed", started.failure._tag);
      return { reason: "mint-unreachable" };
    }
    watch(started.success);
    return null;
  };
  nostr.onInboxEvent(async (ev) => {
    if (ev._tag !== "ChatMessageReceived" || ev.editOf !== null) return;
    const b = ev.body;
    const text =
      b._tag === "TokenBody" ? b.token : b._tag === "TextBody" ? b.text : null;
    const inc = text ? D.readIncomingCashu(text) : null;
    if (!text || !inc) return;
    await whenHydrated();
    const res = await wallet.receive(text);
    let rec: { operationId: string; sats: number };
    if (isOk(res))
      rec = { operationId: res.success.operationId, sats: res.success.amount };
    else {
      const f = res.failure;
      if (
        f._tag === "MintUnreachable" ||
        f._tag === "ReceiveDeferred" ||
        f._tag === "CounterLockTimeout"
      )
        throw f;
      if (
        f._tag === "TokenAlreadyKnown" &&
        f.operationId !== null &&
        !(await ledger.hasReceipt(f.operationId)) &&
        (await wallet.isReceived(f.operationId))
      )
        rec = { operationId: f.operationId, sats: inc.amount };
      else return;
    }
    await settling(async () => {
      const { payments } = await ledger.records();
      if (payments.some((p) => p.cashuReceive?.operationId === rec.operationId))
        return;
      const named = D.paymentNamedBy(inc, payments);
      const payerPubkey = ev.from;
      if (
        named?.bitcoin &&
        rec.sats >= named.bitcoin.sats &&
        (await ledger.completePayment(named, {
          cashuReceive: rec,
          payerPubkey,
        }))
      )
        return;
      if (named?.status === "paid")
        return ledger.recordReceipt({
          operationId: rec.operationId,
          method: "cashu",
          sats: rec.sats,
          paymentId: named.id,
        });
      await ledger.recordDirectTransfer({
        operationId: rec.operationId,
        sats: rec.sats,
        czkPerBtc: await czkPerBtc(),
        mintUrl: inc.mint,
        payerPubkey,
        note: D.paymentNote(inc.memo),
      });
    });
  });
  return {
    request: (id: string) => {
      const hit = reqs.get(id);
      if (hit) return hit;
      const req = startRequest(id).finally(() => reqs.delete(id));
      reqs.set(id, req);
      return req;
    },
    resume,
    stop: async () => {
      retry.clear();
      await run(Scope.close(scope, Ef.Exit.void));
    },
  };
};
export type WithdrawFailure =
  | "lnurl-failed"
  | "insufficient-funds"
  | "amount-too-small"
  | "mint-unreachable"
  | "payment-failed";
export interface WithdrawalQuote {
  target: D.WithdrawTarget;
  mint: LS.MintUrl;
  amountSats: number;
  feeSats: number;
  totalSats: number;
  wholeBalance: boolean;
  plan:
    | { kind: "melt"; invoice: LS.Bolt11Invoice; cost: LS.MeltCost }
    | { kind: "send"; to: LN.Pubkey };
}
export interface WithdrawalOutcome {
  status: "done" | "pending";
  withdrawal: D.Withdrawal;
}
const wdFail = (e: LS.MeltError | LS.SendError): WithdrawFailure =>
  e._tag === "InsufficientFunds"
    ? "insufficient-funds"
    : e._tag === "AmountConsumedByFee"
      ? "amount-too-small"
      : e._tag === "MintUnreachable" || e._tag === "CounterLockTimeout"
        ? "mint-unreachable"
        : "payment-failed";
const WD_REF = "fazole.withdrawal:";
export const createWithdrawals = (
  ledger: D.Ledger,
  nostr: Nostr,
  wallet: Wallet,
) => {
  const refOf = (id: string) => `${WD_REF}${id}`;
  const serially = serialQueue("withdrawal");
  const failWd = (id: D.Withdrawal["id"], error: string) =>
    ledger.finishWithdrawal(id, { status: "failed", error });
  const priceMelt = (mint: LS.MintUrl, invoice: LS.Bolt11Invoice) =>
    wallet.call(LS.Melt, (m) =>
      Effect.flatMap(m.quote(new LS.MeltDraft({ mint, invoice })), m.cost),
    );
  const meltQ = (
    target: D.WithdrawTarget,
    mint: LS.MintUrl,
    cost: LS.MeltCost,
    invoice: LS.Bolt11Invoice,
    wholeBalance: boolean,
  ): WithdrawalQuote => ({
    target,
    mint,
    amountSats: cost.quote.amount,
    feeSats: cost.maxTotal - cost.quote.amount,
    totalSats: cost.maxTotal,
    wholeBalance,
    plan: { kind: "melt", invoice, cost },
  });
  const sendOnce = (mint: LS.MintUrl, amount: number) => {
    const d = new LS.SendDraft({
      mint,
      amount: LS.Amount.make(amount),
      produceAs: "pending",
    });
    return wallet.call(LS.Send, (s) => s.send(d));
  };
  nostr.onOutboxResult(WD_REF, async (res) => {
    const w = (await ledger.records()).withdrawals.find(
      (x) => refOf(x.id) === res.ref,
    );
    if (!w?.operationId) return;
    if (res._tag === "OutboxJobSucceeded") {
      await wallet.forgetSend(w.operationId);
      await ledger.finishWithdrawal(w.id, { status: "done" });
      const to = LN.decodeNpub(w.target);
      if (to) await nostr.sendPaymentNotice(to);
      return;
    }
    await wallet.returnSend(w.operationId);
    await failWd(w.id, res.detail || res.reason);
  });
  const resumeSends = () =>
    serially(async () => {
      const grace = nowSeconds() - 120;
      const { withdrawals } = await ledger.records();
      const [sends, queued] = await Promise.all([
        wallet.pendingSends(),
        nostr.queuedRefs(),
      ]);
      for (const w of withdrawals) {
        if (w.kind !== "cashu_chat" || w.status !== "pending") continue;
        if (w.operationId === null) {
          if (w.createdAtSec <= grace) await failWd(w.id, "Interrupted");
          continue;
        }
        const send = sends.find((s) => s.id === w.operationId);
        const to = LN.decodeNpub(w.target);
        if (send && to && !queued.has(refOf(w.id)))
          await nostr.sendToken(to, send.tokenText, refOf(w.id));
      }
      const live = new Set(
        withdrawals.flatMap((w) =>
          w.status === "failed" || !w.operationId ? [] : [w.operationId],
        ),
      );
      for (const s of sends)
        if (!live.has(s.id) && s.createdAt <= grace)
          await wallet.returnSend(s.id);
    });
  const resumeMelts = async () => {
    const res = await wallet.call(LS.Melt, (m) => m.resumePending);
    if (isErr(res)) return;
    const { withdrawals } = await ledger.records();
    for (const r of res.success) {
      const w = withdrawals.find(
        (x) => x.status === "pending" && x.quoteId === r.quoteId,
      );
      if (!w) continue;
      const feeSats = r.receipt
        ? r.receipt.feePaid + r.receipt.swapFee
        : undefined;
      if (r.status === "paid")
        await ledger.finishWithdrawal(w.id, { status: "done", feeSats });
      else if (r.status === "unpaid") await failWd(w.id, "PaymentFailed");
    }
  };
  return {
    quote: async (
      target: D.WithdrawTarget,
      opts?: { amountSats?: number | undefined },
    ): Promise<Ef.Result.Result<WithdrawalQuote, WithdrawFailure>> => {
      const src = await wallet.richestMint();
      if (!src) return fail("insufficient-funds");
      const req = opts?.amountSats;
      if (target.kind === "lightning_invoice") {
        const cost = await priceMelt(src.mint, target.invoice);
        if (isErr(cost)) return fail(wdFail(cost.failure));
        return cost.success.maxTotal > src.sats
          ? fail("insufficient-funds")
          : ok(meltQ(target, src.mint, cost.success, target.invoice, false));
      }
      if (target.kind === "lightning_address") {
        let amt = req ?? src.sats;
        for (let i = 0; i < 6 && amt > 0; i++) {
          let inv: LS.Bolt11Invoice;
          try {
            const { pr } = await LS.fetchLnurlInvoiceForTarget(
              target.target,
              amt,
            );
            inv = LS.Bolt11Invoice.make(pr);
          } catch (e) {
            warn("LNURL invoice failed")(e);
            return fail("lnurl-failed");
          }
          const cost = await priceMelt(src.mint, inv);
          if (isErr(cost)) return fail(wdFail(cost.failure));
          const over = cost.success.maxTotal - src.sats;
          if (over <= 0)
            return ok(
              meltQ(target, src.mint, cost.success, inv, req === undefined),
            );
          if (req !== undefined) return fail("insufficient-funds");
          amt -= over;
        }
        return fail(amt > 0 ? "insufficient-funds" : "amount-too-small");
      }
      const [ppk, count] = await Promise.all([
        wallet.inputFeePpk(src.mint),
        wallet.availableProofCount(src.mint),
      ]);
      const feeSats = Math.ceil(((ppk ?? 0) * count) / 1000);
      const amountSats = req ?? src.sats - feeSats;
      if (amountSats <= 0) return fail("amount-too-small");
      if (amountSats + feeSats > src.sats) return fail("insufficient-funds");
      return ok({
        target,
        mint: src.mint,
        amountSats,
        feeSats,
        totalSats: amountSats + feeSats,
        wholeBalance: req === undefined,
        plan: { kind: "send", to: target.pubkey },
      });
    },
    execute: async (
      q: WithdrawalQuote,
      opts?: { pledge?: D.PledgeRepayment | undefined },
    ): Promise<Ef.Result.Result<WithdrawalOutcome, WithdrawFailure>> => {
      if (q.plan.kind === "melt") {
        const { cost, invoice } = q.plan;
        const { mint, quoteId, amount } = cost.quote;
        const w = await ledger.createWithdrawal({
          kind: q.target.kind,
          target:
            q.target.kind === "lightning_address" ? q.target.target : invoice,
          amountSats: amount,
          feeSats: null,
          mintUrl: mint,
          quoteId,
          invoice,
          pledge: opts?.pledge,
        });
        const draft = new LS.MeltDraft({
          mint,
          invoice,
          quoteId,
          maxTotal: cost.maxTotal,
        });
        const paid = await wallet.call(LS.Melt, (m) => m.melt(draft));
        if (isOk(paid)) {
          const feeSats = paid.success.feePaid + paid.success.swapFee;
          const amountSats = paid.success.paidAmount;
          await ledger.finishWithdrawal(w.id, {
            status: "done",
            amountSats,
            feeSats,
          });
          return ok({
            status: "done",
            withdrawal: { ...w, status: "done", amountSats, feeSats },
          });
        }
        if (paid.failure._tag === "PaymentPending")
          return ok({ status: "pending", withdrawal: w });
        await failWd(w.id, paid.failure._tag);
        return fail(wdFail(paid.failure));
      }
      const { to } = q.plan;
      const out = await serially(
        async (): Promise<
          Ef.Result.Result<WithdrawalOutcome, WithdrawFailure>
        > => {
          const created = await ledger.createWithdrawal({
            kind: "cashu_chat",
            target: q.target.kind === "cashu_chat" ? q.target.npub : "",
            amountSats: q.amountSats,
            feeSats: null,
            mintUrl: q.mint,
            pledge: opts?.pledge,
          });
          let sent = await sendOnce(q.mint, q.amountSats);
          for (let step = 1; step <= (q.wholeBalance ? 3 : 0); step++) {
            if (
              isOk(sent) ||
              sent.failure._tag !== "InsufficientFunds" ||
              q.amountSats - step <= 0
            )
              break;
            sent = await sendOnce(q.mint, q.amountSats - step);
          }
          if (isErr(sent)) {
            await failWd(created.id, sent.failure._tag);
            return fail(wdFail(sent.failure));
          }
          const { operationId, tokenText, feePaid, amount } = sent.success;
          const w = await ledger.updateWithdrawal(created.id, {
            operationId,
            amountSats: amount,
            feeSats: feePaid,
          });
          try {
            await nostr.sendToken(to, tokenText, refOf(w.id));
          } catch (e) {
            warn("Linky withdrawal not queued")(e);
            if (await wallet.returnSend(operationId))
              await failWd(w.id, "NotQueued");
            return fail("payment-failed");
          }
          return ok({ status: "pending", withdrawal: w });
        },
      );
      return out ?? fail("payment-failed");
    },
    resume: async () => {
      await Promise.all([resumeSends(), resumeMelts()]);
    },
  };
};
export type Withdrawals = ReturnType<typeof createWithdrawals>;
export const createPledges = (c: {
  ledger: D.Ledger;
  settings: D.SettingsRepository;
  nostr: Nostr;
  withdrawals: Withdrawals;
  czkPerBtc: () => Promise<number | null>;
  whenHydrated: () => Promise<void>;
}) => {
  const { ledger, settings, nostr, withdrawals, czkPerBtc, whenHydrated } = c;
  const serially = exclusive();
  const retry = makeTimer();
  let pending = false;
  const current = () => run(D.readPledge(settings));
  const save = (p: D.Pledge | null) => run(D.savePledge(settings, p));
  const retryLater = () =>
    retry.set(D.FORWARD_RETRY_SEC * 1000, () => void reconcile());
  const tell = (p: D.Pledge, text: string, label: string) => {
    const cid = LN.ClientId.make(SY.createId());
    return nostr
      .sendText(
        p.pubkey,
        LN.MessageText.make(text),
        cid,
        `fazole.pledge:${cid}`,
      )
      .catch(warn(label));
  };
  const remOf = async (p: D.Pledge) =>
    D.pledgeRemainingCzk(p, (await ledger.records()).withdrawals);
  const forward = async (p: D.Pledge, rem: D.CzkAmount) => {
    const owned = ledger.ownedHere();
    const inflows = D.unforwardedInflows(
      p,
      await ledger.records(),
      nowSeconds(),
    ).filter((i) => i.ownerId !== null && owned.has(i.ownerId));
    if (!inflows.length) return;
    const rate = await czkPerBtc();
    if (rate === null) return retryLater();
    const plan = D.planForward(
      rem,
      inflows.reduce((s, i) => s + i.sats, 0),
      rate,
    );
    if (!plan) return;
    const target: D.WithdrawTarget = {
      kind: "cashu_chat",
      pubkey: p.pubkey,
      npub: LN.encodeNpub(p.pubkey),
    };
    let quoted = await withdrawals.quote(target, {
      amountSats: plan.amountSats,
    });
    if (isErr(quoted) && quoted.failure === "insufficient-funds") {
      const whole = await withdrawals.quote(target);
      if (isOk(whole) && whole.success.amountSats < plan.amountSats)
        quoted = whole;
    }
    if (isErr(quoted)) {
      console.warn("[fazole] pledge forward not quoted", quoted.failure);
      return retryLater();
    }
    const czk = D.repaymentCzkFor(plan, quoted.success.amountSats, rate);
    const exec = await withdrawals.execute(quoted.success, {
      pledge: { czk, sources: inflows.map((i) => i.id) },
    });
    if (isErr(exec)) {
      console.warn("[fazole] pledge forward failed", exec.failure);
      return retryLater();
    }
    const msg = D.pledgeRepaymentMessage(
      exec.success.withdrawal.amountSats,
      czk,
      await remOf(p),
      p.amountCzk,
    );
    await tell(p, msg, "pledge repayment not told");
  };
  const reconcile = (): Promise<void> => {
    if (pending) return Promise.resolve();
    pending = true;
    return serially(async () => {
      pending = false;
      await whenHydrated();
      const p = await current();
      if (!p) return;
      const rem = await remOf(p);
      if (rem > 0) await forward(p, rem);
      if (D.isPledgeSettled(p, (await ledger.records()).withdrawals))
        await save(null);
    }).catch(warn("pledge reconcile failed"));
  };
  return {
    current,
    open: (contact: ResolvedContact, amountCzk: D.CzkAmount) =>
      serially(async () => {
        await whenHydrated();
        if (await current()) throw new Error("a pledge is open");
        const p: D.Pledge = {
          pubkey: contact.pubkey,
          address: contact.address,
          amountCzk,
          createdAtSec: nowSeconds(),
        };
        await save(p);
        await tell(
          p,
          D.pledgeOpenedMessage(amountCzk),
          "pledge opening not told",
        );
        return p;
      }),
    reconcile,
    stop: retry.clear,
  };
};
const decodedSupport = LN.decodeNpub(
  "npub1wfxgaznkc7xz9t7zk6mwrn665twz6ghqdgmx0l3lumus2hhjs0yquvld92",
);
if (!decodedSupport) throw new Error("the support npub does not decode");
const supportPubkey: LN.Pubkey = decodedSupport;
const SUPPORT_REF = "support:";
const createSupportChat = (
  conv: SY.ConversationsRepository,
  nostr: Nostr,
  whenHydrated: () => Promise<void>,
) => {
  const serially = exclusive();
  const storeMsg = (
    rumorId: LN.RumorId,
    direction: "in" | "out",
    text: string,
    createdAtSec: number,
    status: D.SupportMessageStatus,
    clientId: LN.ClientId | null,
  ) =>
    run(
      D.storeSupportMessage(conv, {
        rumorId,
        direction,
        text,
        createdAtSec,
        author: direction === "in" ? supportPubkey : nostr.pubkey,
        status,
        clientId,
      }),
    );
  nostr.onInboxEvent(async (ev) => {
    if (
      (ev._tag !== "ChatMessageReceived" &&
        ev._tag !== "OwnChatMessageConfirmed") ||
      ev.editOf !== null ||
      ev.body._tag !== "TextBody"
    )
      return;
    const inc = ev._tag === "ChatMessageReceived";
    if ((inc ? ev.from : ev.to) !== supportPubkey) return;
    await whenHydrated();
    const { text } = ev.body;
    await serially(async () => {
      const dir = inc ? "in" : "out";
      const stored = await storeMsg(
        ev.messageId,
        dir,
        text,
        ev.sentAt,
        "sent",
        ev.clientId,
      );
      if (!stored && !inc)
        await run(
          D.setSupportMessageStatus(conv, { rumorId: ev.messageId }, "sent"),
        );
    });
  });
  nostr.onOutboxResult(SUPPORT_REF, async (res) => {
    await whenHydrated();
    const okJob = res._tag === "OutboxJobSucceeded";
    const match = okJob
      ? { rumorId: res.receipt.rumorId }
      : { clientId: LN.ClientId.make(res.ref.slice(SUPPORT_REF.length)) };
    await serially(() =>
      run(D.setSupportMessageStatus(conv, match, okJob ? "sent" : "failed")),
    );
  });
  return {
    send: (text: string) =>
      serially(async () => {
        const content = LN.MessageText.make(text.trim());
        const cid = LN.ClientId.make(SY.createId());
        const r = await nostr.sendText(
          supportPubkey,
          content,
          cid,
          `${SUPPORT_REF}${cid}`,
        );
        await storeMsg(
          r.rumorId,
          "out",
          content,
          r.sentAt,
          "pending",
          cid,
        ).catch(warn("support message not stored"));
      }),
    markSeen: (atSec: number) =>
      serially(() => run(D.markSupportChatSeen(conv, atSec))),
    live: { all: D.readSupportChat(conv), subscribe: conv.subscribe },
  };
};
interface ServicePorts {
  kv: EV.KeyValueStorage;
  outboxStore: Ef.Layer.Layer<LN.OutboxStore>;
  inboxCursorStore?: Ef.Layer.Layer<LN.InboxCursorStore> | undefined;
  keyValueStore?: Ef.Layer.Layer<LS.KeyValueStore> | undefined;
  transport?: Ef.Layer.Layer<LN.NostrTransport> | undefined;
  fetchRates?:
    | ((signal: AbortSignal) => Promise<LS.FiatRates | null>)
    | undefined;
  fetch?: typeof fetch | undefined;
  onOnline?: ((listener: () => void) => () => void) | undefined;
  deferUpdateWhile?: (<A>(work: Promise<A>) => Promise<A>) | undefined;
}
const createAppServices = (
  account: D.Account,
  store: SY.LinkyStore,
  config: AppConfig,
  ports: ServicePorts,
) => {
  const repos = D.makeRepositories(store);
  const { settings, transactions, conversations } = repos;
  const ledger = D.makeLedger(transactions, ports.kv);
  const whenHydrated = () => D.whenHydrated(store);
  const linkstr = makeLinkstrRuntime(
    account.secretKey,
    config.nostrRelays,
    config.allowInsecureLocalhostRelays,
    ports.outboxStore,
    ports.transport,
    ports.inboxCursorStore,
  );
  const linkshu = makeLinkshuRuntime(
    account.cashuSeed,
    repos.wallet,
    ports.keyValueStore,
  );
  const nostr = createNostr(
    linkstr,
    account.pubkey,
    config.nostrRelays,
    ports.outboxStore,
  );
  const wallet = createWallet(
    linkshu,
    account.secretKey,
    ports.deferUpdateWhile,
  );
  const fetchRates = ports.fetchRates ?? LS.fetchFiatRates;
  let latestRate: LS.FiatRates | null = null;
  let rateReq: Promise<number | null> | null = null;
  const czkPerBtc = () =>
    latestRate && !LS.isFiatRatesStale(latestRate)
      ? Promise.resolve(latestRate.czkPerBtc)
      : (rateReq ??= fetchRates(AbortSignal.timeout(8_000))
          .then((r) => {
            if (r) latestRate = r;
            return LS.isFiatRatesStale(latestRate)
              ? null
              : (latestRate?.czkPerBtc ?? null);
          })
          .catch((e: unknown) => (warn("fiat rates unavailable")(e), null))
          .finally(() => void (rateReq = null)));
  const loadShop = () => run(D.readShop(settings));
  const mintUrl = D.readMintUrl(settings, config.mintUrl);
  const moneta = D.readMonetaConnection(settings);
  const bitcoinPayments = createBitcoinPayments({
    ledger,
    nostr,
    wallet,
    czkPerBtc,
    mintUrl: () => run(mintUrl),
    shopName: async () => (await loadShop())?.name ?? null,
    whenHydrated,
  });
  const withdrawals = createWithdrawals(ledger, nostr, wallet);
  const bankPayments = createBankPayments({
    ledger,
    api: createMonetaApi(ports.fetch),
    connection: () => run(moneta),
    saveConnection: (c) => run(D.saveMonetaConnection(settings, c)),
    shopIban: async () => (await loadShop())?.iban ?? null,
  });
  const pledges = createPledges({
    ledger,
    settings,
    nostr,
    withdrawals,
    czkPerBtc,
    whenHydrated,
  });
  const supportChat = createSupportChat(conversations, nostr, whenHydrated);
  const settle = async (id: string, fn: (p: D.Payment) => Promise<boolean>) => {
    const p = await ledger.payment(id);
    return p ? fn(p) : false;
  };
  const saveShop = async (shop: D.ShopProfile) => {
    await run(D.saveShop(settings, shop));
    void nostr.publishProfile(shop);
  };
  const setLive = <A>(all: Ef.Effect.Effect<A>) => ({
    all,
    subscribe: settings.subscribe,
  });
  const profiles = new Map<LN.Pubkey, Promise<PayerProfile | null>>();
  let started = false;
  const stops: (() => void)[] = [];
  return {
    account,
    config,
    store,
    czkPerBtc,
    bankPayments,
    withdrawals,
    pledges,
    supportChat,
    hideHistory: ledger.hideFromHistory,
    shop: {
      save: saveShop,
      setPicture: async (image: ImageFile | null) => {
        const picture = image
          ? await uploadToBlossom(
              image,
              account.secretKey,
              config.blossomServerUrl,
            )
          : null;
        const shop = await loadShop();
        if (!shop) throw new Error("the account has no shop");
        await saveShop({ ...shop, picture });
      },
    },
    saveOfferTips: (v: boolean) => run(D.saveOfferTips(settings, v)),
    saveBitcoinQrMode: (m: D.BitcoinQrMode) =>
      run(D.saveBitcoinQrMode(settings, m)),
    saveMintUrl: (u: string) => run(D.saveMintUrl(settings, u)),
    payments: {
      create: ledger.createPayment,
      requestBitcoin: bitcoinPayments.request,
      markPaid: (id: string) =>
        settle(id, (p) => ledger.completePayment(p, "bank")),
      cancel: (id: string) => settle(id, ledger.cancelPayment),
    },
    payerProfile: (pk: LN.Pubkey) => {
      const hit = profiles.get(pk);
      if (hit) return hit;
      const req = nostr.fetchProfile(pk);
      profiles.set(pk, req);
      void req.then((p) => p === null && profiles.delete(pk));
      return req;
    },
    sendCashRequest: async (to: LN.Pubkey, text: string) => {
      if (to === supportPubkey) return supportChat.send(text);
      const cid = LN.ClientId.make(SY.createId());
      const content = LN.MessageText.make(text.trim());
      await nostr.sendText(to, content, cid, `fazole.cash-request:${cid}`);
    },
    live: {
      shop: setLive(D.readShop(settings)),
      offerTips: setLive(D.readOfferTips(settings)),
      bitcoinQrMode: setLive(D.readBitcoinQrMode(settings)),
      moneta: setLive(moneta),
      mintUrl: setLive(mintUrl),
      pledge: setLive(D.readPledge(settings)),
      supportChat: supportChat.live,
      records: {
        all: D.readFazoleRecords(transactions),
        subscribe: transactions.subscribe,
      },
      balances: {
        all: Effect.promise(wallet.balances),
        subscribe: repos.wallet.subscribe,
      },
    },
    start: () => {
      if (started) return;
      started = true;
      nostr.start();
      void whenHydrated().then(() => {
        void loadShop().then(
          (s) => s && (s.name || s.picture) && void nostr.publishProfile(s),
        );
        void bitcoinPayments.resume();
        void withdrawals.resume();
        const rec = () => void pledges.reconcile();
        rec();
        stops.push(transactions.subscribe(rec), settings.subscribe(rec));
        const online = ports.onOnline?.(() => {
          void bitcoinPayments.resume();
          rec();
        });
        if (online) stops.push(online);
      });
    },
    dispose: async () => {
      stops.splice(0).forEach((s) => s());
      pledges.stop();
      bankPayments.stop();
      await bitcoinPayments.stop();
      await Promise.all([linkstr.dispose(), linkshu.dispose()]);
    },
  };
};
type AppServices = ReturnType<typeof createAppServices>;
type Session =
  | { _tag: "SignedOut" | "Opening" }
  | { _tag: "Failed"; reason: EV.EvoluOpenFailureReason }
  | { _tag: "SignedIn"; services: AppServices; restored: boolean };
export interface DevicePlatform {
  kv: EV.KeyValueStorage;
  openStore: (account: D.Account) => Promise<SY.LinkyStore>;
  servicePorts: (account: D.Account) => ServicePorts;
  saveRecoverySeed: (account: D.Account, shopName: string | null) => void;
  reload: () => void;
  resetDevice: () => void;
}
export const createDevice = (config: AppConfig, platform: DevicePlatform) => {
  let session: Session = { _tag: "SignedOut" };
  const listeners = new Set<() => void>();
  const setSession = (next: Session) => {
    session = next;
    listeners.forEach((fn) => fn());
  };
  const open = async (account: D.Account, restored: boolean) => {
    setSession({ _tag: "Opening" });
    try {
      const services = createAppServices(
        account,
        await platform.openStore(account),
        config,
        platform.servicePorts(account),
      );
      services.start();
      setSession({ _tag: "SignedIn", services, restored });
      return services;
    } catch (e) {
      setSession({ _tag: "Failed", reason: EV.classifyEvoluOpenError(e) });
      throw e;
    }
  };
  let prepared: Promise<D.Account> | null = null;
  const prepareAccount = () => {
    prepared ??= run(Effect.flatMap(D.createRecoverySeed, D.deriveAccount));
    prepared.catch(() => void (prepared = null));
    return prepared;
  };
  const stored = D.loadStoredAccount(platform.kv);
  if (stored)
    void open(stored, false).catch(warn("could not open local database"));
  return {
    session: () => session,
    subscribe: (fn: () => void) => (
      listeners.add(fn),
      () => void listeners.delete(fn)
    ),
    prepareAccount: () => void prepareAccount(),
    createAccount: async (shop: D.ShopProfile) => {
      if (session._tag !== "SignedOut") return;
      const account = await prepareAccount();
      D.storeAccount(platform.kv, account);
      const services = await open(account, false);
      await services.shop.save(shop);
      platform.saveRecoverySeed(account, shop.name);
    },
    restoreAccount: async (
      seed: string,
    ): Promise<Ef.Result.Result<void, D.InvalidRecoverySeed>> => {
      const derived = await run(Effect.result(D.deriveAccount(seed)));
      if (isErr(derived)) return fail(derived.failure);
      const account = derived.success;
      const replaced = D.loadStoredAccount(platform.kv);
      if (replaced && replaced.npub !== account.npub) {
        if (session._tag === "SignedIn") await session.services.dispose();
        await LS.runLinkshu(
          {
            bip39Seed: account.cashuSeed,
            keyValueStore: platform.servicePorts(account).keyValueStore,
          },
          Effect.flatMap(LS.Restore, (r) => r.wipeSeedBoundState),
        );
      }
      D.storeAccount(platform.kv, account);
      EV.markAwaitingFirstHydration(platform.kv, account.appMnemonic);
      if (session._tag === "SignedOut") await open(account, true);
      else platform.reload();
      return Result.void;
    },
    reload: platform.reload,
    resetDevice: platform.resetDevice,
  };
};
export type Device = ReturnType<typeof createDevice>;
export const DeviceContext = React.createContext<Device | null>(null);
export const useDevice = () => {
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
export const useAccountHydrated = () => useHydrated(useAppServices().store);
export const useLive = <A, F>(
  pick: (l: AppServices["live"]) => {
    readonly all: Ef.Effect.Effect<A>;
    readonly subscribe: (fn: () => void) => () => void;
  },
  fb: F,
) => useLiveValue<A | F>(pick(useAppServices().live), fb);
export const usePayerProfile = (pk: LN.Pubkey | null): PayerProfile | null => {
  const { payerProfile } = useAppServices();
  const [got, setGot] = React.useState<{
    pk: LN.Pubkey;
    p: PayerProfile | null;
  } | null>(null);
  React.useEffect(() => {
    if (!pk) return;
    let live = true;
    void payerProfile(pk).then((p) => live && setGot({ pk, p }));
    return () => void (live = false);
  }, [payerProfile, pk]);
  return got?.pk === pk ? got.p : null;
};
export const usePledgeStatus = () => {
  const pledge = useLive((l) => l.pledge, undefined);
  const ws = useLive((l) => l.records, null)?.withdrawals;
  return React.useMemo(
    () =>
      pledge
        ? { pledge, remainingCzk: D.pledgeRemainingCzk(pledge, ws ?? []) }
        : null,
    [pledge, ws],
  );
};
export const useCzkRate = () => {
  const { czkPerBtc } = useAppServices();
  const [rate, setRate] = React.useState<number | null | undefined>(undefined);
  React.useEffect(() => {
    let live = true;
    void czkPerBtc().then((r) => live && setRate(r));
    return () => void (live = false);
  }, [czkPerBtc]);
  return rate;
};

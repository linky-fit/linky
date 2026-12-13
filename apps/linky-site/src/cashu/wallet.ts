import * as L from "@linky-fit/linkshu";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Effect, Layer, Schema } from "effect";

const [J, S, flat, sy] = [
  Schema.fromJsonString,
  Schema,
  Effect.flatMap,
  Effect.sync,
];
const SeedJ = J(
  S.Array(S.Int.check(S.isBetween({ minimum: 0, maximum: 255 }))).check(
    S.isBetweenLength(64, 64),
  ),
);
const ProofsJ = J(S.Array(L.StoredProof));
const OpsJ = J(S.Array(L.StoredOperation));
const LeaseJ = J(S.Struct({ lease: L.LeaseId, expiresAtMs: S.Number }));
const PendingJ = J(
  S.Struct({ quote: L.MeltQuote, invoice: L.Bolt11Invoice, address: S.String }),
);
const DoneJ = J(
  S.Struct({
    amountSent: S.Number,
    changeAmount: S.Number,
    changeToken: S.NullOr(S.String),
    feePaid: S.NullOr(S.Number),
    mint: S.String,
    lightningAddress: S.String,
  }),
);

type Codec<A> = Schema.Codec<A, string, never, never>;
const getJ = <A>(key: string, s: Codec<A>): A | null => {
  const raw = localStorage.getItem(key);
  return raw === null ? null : S.decodeUnknownSync(s)(raw);
};
const setJ = <A>(key: string, s: Codec<A>, v: A) =>
  localStorage.setItem(key, S.encodeSync(s)(v));

export const getErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === "string") return error || fallback;
  if (!(error instanceof Error)) return fallback;
  if (error.message !== "") return error.message;
  const f = JSON.stringify(error, (k: string, v: unknown) =>
    k === "_tag" ? undefined : v,
  );
  return !f || f === "{}" ? error.name : `${error.name} ${f}`;
};

export const describeMeltFailure = (e: unknown): string =>
  e instanceof L.InsufficientFunds
    ? `Insufficient funds: required ${e.required}, available ${e.available}`
    : e instanceof L.MintRejected
      ? e.detail
      : e instanceof L.PaymentFailed
        ? `Lightning payment failed: ${e.detail ?? "no detail from the mint"}`
        : getErrorMessage(e, "Redeem failed");

const walletStorage = (prefix: string) => {
  const k = (s: string) => `${prefix}.${s}`;
  const [pk, ok] = [k("proofs"), k("operations")];
  const seed =
    getJ(k("seed"), SeedJ) ??
    Array.from(crypto.getRandomValues(new Uint8Array(64)));
  if (localStorage.getItem(k("seed")) === null) setJ(k("seed"), SeedJ, seed);
  const proofs = () => getJ(pk, ProofsJ) ?? [];
  const ops = () => getJ(ok, OpsJ) ?? [];
  const lk = (n: string) => k(`lease.${n}`);
  const vk = (n: string) => k(`value.${n}`);
  const leaseOf = (n: string) => getJ(lk(n), LeaseJ);
  const setLease = (n: string, lease: L.LeaseId, ttlMs: number) =>
    setJ(lk(n), LeaseJ, { lease, expiresAtMs: Date.now() + ttlMs });
  return {
    bip39Seed: L.Bip39Seed.make(Uint8Array.from(seed)),
    proofStore: Layer.succeed(L.ProofStore, {
      ...L.proofReadsOf(sy(proofs)),
      write: (batch) =>
        sy(() => {
          const byId = new Map(proofs().map((r) => [r.id, r]));
          const stored = L.applyProofWrite(
            byId,
            batch,
            L.UnixSeconds.make(Math.floor(Date.now() / 1000)),
          );
          setJ(pk, ProofsJ, [...byId.values()]);
          return stored;
        }),
    }),
    operationStore: Layer.succeed(L.OperationStore, {
      loadAll: sy(ops),
      insert: (op) =>
        sy(() => {
          const id = L.OperationId.make(L.deriveStoreId(L.operationKeyOf(op)));
          const stored = new L.StoredOperation({ ...op, id });
          setJ(ok, OpsJ, [...ops().filter((r) => r.id !== id), stored]);
          return stored;
        }),
      update: (id, patch) =>
        sy(() =>
          setJ(
            ok,
            OpsJ,
            ops().map((r) =>
              r.id === id ? L.applyOperationPatch(r, patch) : r,
            ),
          ),
        ),
    }),
    keyValueStore: Layer.succeed(L.KeyValueStore, {
      get: (n) => sy(() => localStorage.getItem(vk(n))),
      set: (n, v) => sy(() => localStorage.setItem(vk(n), v)),
      remove: (n) => sy(() => localStorage.removeItem(vk(n))),
      listKeys: (p) =>
        sy(() =>
          Object.keys(localStorage)
            .filter((x) => x.startsWith(vk(p)))
            .map((x) => x.slice(vk("").length)),
        ),
      tryAcquireLease: (n, ttlMs) =>
        sy(() => {
          if ((leaseOf(n)?.expiresAtMs ?? 0) > Date.now()) return null;
          const lease = L.LeaseId.make(crypto.randomUUID());
          setLease(n, lease, ttlMs);
          return leaseOf(n)?.lease === lease ? lease : null;
        }),
      renewLease: (n, lease, ttlMs) =>
        sy(() => {
          if (leaseOf(n)?.lease === lease) setLease(n, lease, ttlMs);
        }),
      releaseLease: (n, lease) =>
        sy(() => {
          if (leaseOf(n)?.lease === lease) localStorage.removeItem(lk(n));
        }),
    }),
  };
};

type Run = <V, E>(e: Effect.Effect<V, E, L.LinkshuServices>) => Promise<V>;
type Ask = <T, V, E>(
  s: Effect.Effect<T, never, L.LinkshuServices>,
  f: (x: T) => Effect.Effect<V, E, L.LinkshuServices>,
) => Promise<V>;

const withWallet = async <A>(
  token: string,
  use: (
    ask: Ask,
    key: string,
    parsed: NonNullable<ReturnType<typeof L.parseTokenText>> & {
      mint: L.MintUrl;
    },
  ) => Promise<A>,
): Promise<A> => {
  const [parsed, text] = [L.parseTokenText(token), L.normalizeTokenText(token)];
  if (!parsed?.mint || parsed.unit !== "sat" || !text)
    throw new Error("Invalid sat token");
  const { mint } = parsed;
  const key = `linky.site.wallet.${bytesToHex(sha256(new TextEncoder().encode(text)))}`;
  return navigator.locks.request(key, async () => {
    const config = walletStorage(key);
    const run: Run = async (e) => {
      const r = await L.runLinkshu(config, Effect.result(e));
      if (r._tag === "Failure") throw r.failure;
      return r.success;
    };
    const ask: Ask = (s, f) => run(flat(s, f));
    await ask(L.Tokens, (t) =>
      flat(t.unspentProofs, (ps) =>
        !ps.length && localStorage.getItem(`${key}.initialized`) === null
          ? Effect.tap(t.adoptToken(text), () =>
              sy(() => localStorage.setItem(`${key}.initialized`, "1")),
            )
          : Effect.void,
      ),
    );
    return use(ask, key, { ...parsed, mint });
  });
};

const remainingToken = (proofs: readonly L.StoredProof[]): string | null => {
  const [first, ...rest] = proofs;
  if (!first) return null;
  const p = ({ keysetId: id, amount, secret, C }: L.StoredProof) => ({
    id,
    amount,
    secret,
    C,
  });
  return L.encodeToken({
    mint: first.mint,
    unit: first.unit,
    memo: null,
    proofs: [p(first), ...rest.map(p)],
  });
};

export const inspectToken = (token: string) =>
  withWallet(token, async (ask, key, parsed) => {
    const pending = getJ(`${key}.payment`, PendingJ);
    if (
      !pending &&
      (await ask(L.Validation, (v) => v.checkAll)).unavailableMints.length
    )
      throw new Error("Mint unavailable");
    const [bal, info] = await Promise.all([
      ask(L.Tokens, (t) => t.balances),
      ask(L.Mints, (m) => m.info(parsed.mint)),
    ]);
    const mintHost = new URL(parsed.mint).host;
    const amount = pending ? pending.quote.amount : bal.total;
    return {
      amount,
      totalAmount: parsed.amount,
      isValid: amount > 0,
      mint: parsed.mint,
      mintHost,
      unit: parsed.unit ?? "sat",
      iconUrl:
        L.getMintIconOverride(mintHost) ??
        info.iconUrl ??
        L.GENERIC_MINT_ICON_DATA_URL,
    };
  });

export type TokenSnapshot = Awaited<ReturnType<typeof inspectToken>>;

export const redeemToken = (token: string, addr: string, comment?: string) =>
  withWallet(token, async (ask, key, { mint }) => {
    const info = await ask(L.Mints, (m) => m.info(mint));
    if (
      info.isFakeLightning &&
      !(import.meta.env.VITE_ALLOW_TEST_MINT === "1" && L.isTestMintUrl(mint))
    )
      throw new Error("This testing mint cannot send a real Lightning payment");
    const done = getJ(`${key}.completed`, DoneJ);
    if (done) return done;
    const payKey = `${key}.payment`;
    const finish = async (
      amountSent: number,
      feePaid: number | null,
      lightningAddress: string,
    ) => {
      const proofs = (await ask(L.Tokens, (t) => t.unspentProofs)).filter(
        (p) => p.state === "available",
      );
      const res = {
        amountSent,
        feePaid,
        mint,
        lightningAddress,
        changeAmount: proofs.reduce((s, p) => s + p.amount, 0),
        changeToken: remainingToken(proofs),
      };
      setJ(`${key}.completed`, DoneJ, res);
      localStorage.removeItem(payKey);
      return res;
    };
    const resume = () => ask(L.Melt, (m) => m.resumePending);
    const pending = getJ(payKey, PendingJ);
    if (pending) {
      const state = await ask(L.Melt, (m) => m.status(pending.quote));
      if (state !== "PAID" && state !== "UNPAID")
        throw new Error(
          "Payment is pending. Check again before sending another payment.",
        );
      await resume();
      const restored = await ask(L.Restore, (r) =>
        r.restore(new L.RestoreDraft({ mints: [mint] })),
      );
      const validated = await ask(L.Validation, (v) => v.checkAll);
      if (restored.unavailableMints.length || validated.unavailableMints.length)
        throw new Error(
          "Could not recover payment change from the mint. Try again.",
        );
      if (state === "PAID")
        return finish(pending.quote.amount, null, pending.address);
      localStorage.removeItem(payKey);
    }
    const { total } = await ask(L.Tokens, (t) => t.balances);
    const attempts = L.buildPaymentAmountAttempts(total, total);
    const seen = new Set(attempts);
    let lastError: unknown = new Error("Token is already spent");
    for (const amount of attempts) {
      try {
        const invoice = await L.fetchLnurlInvoiceForTarget(
          addr,
          amount,
          comment,
          async (url) => {
            const d = new URL(url);
            const p = new URL("/api/lnurlp", location.origin);
            p.searchParams.set("address", addr);
            for (const f of ["amount", "comment"]) {
              const v = d.searchParams.get(f);
              if (v) p.searchParams.set(f, v);
            }
            const res = await fetch(p);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res;
          },
        );
        const draft = new L.MeltDraft({
          mint,
          invoice: L.Bolt11Invoice.make(invoice.pr),
        });
        const quote = await ask(L.Melt, (m) => m.quote(draft));
        if (quote.amount + quote.feeReserve > total)
          throw new Error(
            `Insufficient funds: required ${quote.amount + quote.feeReserve}, available ${total}`,
          );
        setJ(payKey, PendingJ, {
          quote,
          invoice: draft.invoice,
          address: addr,
        });
        const rec = await ask(L.Melt, (m) =>
          m.melt(new L.MeltDraft({ ...draft, quoteId: quote.quoteId })),
        );
        return finish(rec.paidAmount, rec.feePaid, addr);
      } catch (error) {
        lastError = error;
        const msg = describeMeltFailure(error);
        if (error instanceof L.InsufficientFunds)
          localStorage.removeItem(payKey);
        else if (error instanceof L.MintRejected) {
          const saved = getJ(payKey, PendingJ);
          if (
            saved &&
            (await ask(L.Melt, (m) =>
              Effect.orElseSucceed(m.status(saved.quote), () => null),
            )) === "UNPAID"
          ) {
            await resume();
            localStorage.removeItem(payKey);
          }
        }
        if (
          localStorage.getItem(payKey) ||
          !L.isRetryablePaymentAmountFailure(msg)
        )
          throw new Error(msg);
        for (const r of L.buildPaymentFailureAmountAttempts(amount, msg)) {
          if (!seen.has(r)) {
            seen.add(r);
            attempts.push(r);
          }
        }
      }
    }
    throw new Error(describeMeltFailure(lastError));
  });

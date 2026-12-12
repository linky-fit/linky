import { describeError } from "./minter";
import * as C from "@cashu/cashu-ts";
import { SQL } from "bun";
import { Schema as S } from "effect";
import { decode as decodeInvoice } from "light-bolt11-decoder";
import { nip19 } from "nostr-tools";
import { StoredProof } from "./db";
import * as http from "./http";

const Str = S.String;
const Num = S.Number;
const OptStr = S.NullOr(Str);
const OptNum = S.NullOr(Num);
export const ForkSnapshot = S.Struct({
  users: S.Array(S.Struct({ pubkey: Str, name: OptStr, mint_url: OptStr })),
  openQuotes: S.Array(
    S.Struct({
      id: Num,
      user: Str,
      mint_url: Str,
      mint_pr: Str,
      quote_id: OptStr,
      amount: OptNum,
      zap_request: S.Unknown,
      has_fork_proofs: S.Boolean,
    }),
  ),
  claims: S.Array(
    S.Struct({
      id: Num,
      user: Str,
      mint_url: Str,
      proof: StoredProof,
      transaction_id: OptNum,
      quote_id: OptStr,
    }),
  ),
  revenue: S.Array(
    S.Struct({ quote_id: Str, amount: Num, proof: StoredProof }),
  ),
  claimStatuses: S.Array(Str),
  spentClaimsReoffered: S.Boolean,
});
export type ForkSnapshot = typeof ForkSnapshot.Type;

const decSnap = S.decodeUnknownSync(ForkSnapshot);
const utf8 = new TextEncoder();
const proofY = ({ secret }: { secret: string }) =>
  C.hashToCurve(utf8.encode(secret)).toHex(true);
const UNSETTLED = ["ready", "inflight"];
// Fork stores amounts as strings and keeps dleq, which old cashu-ts verifies against active keysets only.
const FORK_PROOF = `jsonb_build_object('id',proof->>'id','amount',(proof->>'amount')::int,'secret',proof->>'secret','C',proof->>'C')`;

function readInvoice(inv: string) {
  try {
    const { sections } = decodeInvoice(inv);
    const val = (n: string) => {
      const s = sections.find((c) => c.name === n);
      return s && "value" in s ? s.value : undefined;
    };
    const [ts, exp, msat] = [
      Number(val("timestamp")),
      Number(val("expiry") ?? 3600),
      Number(val("amount")),
    ];
    if (!Number.isSafeInteger(ts) || !Number.isSafeInteger(exp)) return null;
    return {
      expiresAtMs: (ts + exp) * 1000,
      amountSat: Number.isSafeInteger(msat) ? Math.ceil(msat / 1000) : null,
    };
  } catch {
    return null;
  }
}

function groupBy<T>(items: readonly T[], keyOf: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of items) {
    const k = keyOf(x);
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return m;
}
const dups = (vs: readonly string[]) => {
  const seen = new Set<string>();
  return new Set(vs.filter((v) => (seen.has(v) ? true : !seen.add(v))));
};

export function buildPlan(
  fork: ForkSnapshot,
  opPk: string,
  forkMintUrl: string,
) {
  const problems: string[] = [];
  const err = (m: string) => void problems.push(m);
  const byName = new Map(
    fork.users.flatMap((u) =>
      u.name ? [[u.name.toLowerCase(), u.pubkey] as const] : [],
    ),
  );
  const owner = (u: string, src: string) => {
    let pk: string | undefined;
    if (u.startsWith("npub1"))
      try {
        const d = nip19.decode(u);
        if (d.type === "npub") pk = d.data;
      } catch {
        // invalid npub handled below
      }
    else pk = byName.get(u.toLowerCase());
    if (!pk) err(`${src}: owner "${u}" has no pubkey`);
    return pk;
  };
  const chkMint = (u: string, src: string) => {
    if (!URL.canParse(u)) err(`${src}: unreadable mint URL "${u}"`);
  };

  if (!fork.spentClaimsReoffered)
    err(
      "the fork has not run migration 1794043600000_reoffer-unconfirmed-claims, so its spent rows may hold unspent proofs",
    );
  for (const s of fork.claimStatuses)
    if (![...UNSETTLED, "spent"].includes(s))
      err(`l_claims_3 has rows in unknown status "${s}"`);

  const users = fork.users.map(({ pubkey, name, mint_url }) => {
    const low = name?.toLowerCase() ?? null;
    if (!/^[0-9a-f]{64}$/.test(pubkey))
      err(`user "${pubkey}": not a hex pubkey`);
    if (low !== null && !http.isValidUsername(low))
      err(`user ${pubkey}: v3 rejects the name "${name}"`);
    if (mint_url !== null) chkMint(mint_url, `user ${pubkey}`);
    return { pubkey, name: low, mint_url: mint_url ?? forkMintUrl };
  });
  for (const n of dups(users.flatMap((u) => u.name ?? [])))
    err(`name "${n}" belongs to several users`);

  const quotes = fork.openQuotes.flatMap((r) => {
    const src = `transaction ${r.id}`;
    const pubkey = owner(r.user, src);
    const inv = readInvoice(r.mint_pr);
    const amount = r.amount ?? inv?.amountSat ?? null;
    if (!inv) err(`${src}: unreadable invoice`);
    if (!r.quote_id) err(`${src}: no cashu quote id`);
    if (amount === null || amount <= 0) err(`${src}: no amount`);
    if (inv?.amountSat != null && amount !== inv.amountSat)
      err(
        `${src}: amount ${amount} differs from the invoice's ${inv.amountSat}`,
      );
    chkMint(r.mint_url, src);
    if (!pubkey || !inv || !r.quote_id || !amount) return [];
    return [
      {
        mint_url: r.mint_url,
        payment_request: r.mint_pr,
        quote_id: r.quote_id,
        amount,
        pubkey,
        expires_at: new Date(inv.expiresAtMs + 86_400_000).toISOString(),
        serialized_zap_request:
          r.zap_request === null ? null : JSON.stringify(r.zap_request),
        fork_transaction_id: r.id,
        fork_has_proofs: r.has_fork_proofs,
      },
    ];
  });

  const claimKey = (c: ForkSnapshot["claims"][number]) =>
    c.transaction_id === null
      ? `claim ${c.id}`
      : `transaction ${c.transaction_id}`;
  const forkClaims = [...groupBy(fork.claims, claimKey)].flatMap(([src, g]) => {
    const [f] = g;
    if (!f) return [];
    if (new Set(g.map((x) => x.user)).size > 1)
      return (err(`${src}: proofs of several owners`), []);
    if (new Set(g.map((x) => x.mint_url)).size > 1)
      return (err(`${src}: proofs of several mints`), []);
    chkMint(f.mint_url, src);
    const pubkey = owner(f.user, src);
    if (!pubkey) return [];
    const quote_id =
      f.transaction_id === null
        ? `fork-claim:${f.id}`
        : (f.quote_id ?? `fork:${f.transaction_id}`);
    const amount = g.reduce((t, x) => t + x.proof.amount, 0);
    return [
      {
        mint_url: f.mint_url,
        quote_id,
        pubkey,
        amount,
        proofs: g.map((x) => x.proof),
      },
    ];
  });
  const revClaims = [...groupBy(fork.revenue, (r) => r.quote_id)].flatMap(
    ([quote_id, g]) =>
      g[0]
        ? [
            {
              mint_url: forkMintUrl,
              quote_id,
              pubkey: opPk,
              amount: g[0].amount,
              proofs: g.map((x) => x.proof),
            },
          ]
        : [],
  );
  const claims = [...forkClaims, ...revClaims];
  if (dups(claims.map((c) => `${c.mint_url} ${c.quote_id}`)).size)
    err("several claims share the same mint and quote id");
  return { users, quotes, claims, problems };
}
export type CutoverPlan = ReturnType<typeof buildPlan>;

export const readFork = (fork: SQL): Promise<ForkSnapshot> =>
  fork.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
    const statuses = await tx`SELECT DISTINCT status FROM l_claims_3`.values();
    const reoffered =
      await tx`SELECT EXISTS (SELECT 1 FROM pgmigrations WHERE name='1794043600000_reoffer-unconfirmed-claims')`.values();
    return decSnap({
      users: await tx`SELECT pubkey, name, mint_url FROM l_users`,
      openQuotes:
        await tx`SELECT id::int,"user",mint_url,mint_pr,cashu_quote_id AS quote_id,amount::int,zap_request,EXISTS(SELECT 1 FROM l_claims_3 c WHERE c.transaction_id=t.id) AS has_fork_proofs FROM l_transactions t WHERE fulfilled IS NOT TRUE ORDER BY id`,
      claims:
        await tx`SELECT c.id::int,c."user",c.mint_url,${tx.unsafe(FORK_PROOF)} AS proof,c.transaction_id::int,t.cashu_quote_id AS quote_id FROM l_claims_3 c LEFT JOIN l_transactions t ON t.id=c.transaction_id WHERE c.status IN ${tx(UNSETTLED)} ORDER BY c.id`,
      revenue:
        await tx`SELECT quote_id,amount::int,${tx.unsafe(FORK_PROOF)} AS proof FROM l_service_revenue_claims ORDER BY id`,
      claimStatuses: statuses.flat(),
      spentClaimsReoffered: reoffered.flat()[0],
    });
  });

export async function assertNoOtherClients(fork: SQL, v3: SQL) {
  for (const [sql, label] of [
    [fork, "fork"],
    [v3, "v3"],
  ] as const) {
    const [row] =
      await sql`SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()`.values();
    const n = Number(row?.[0]);
    if (n !== 0)
      throw new Error(
        `${label} database has ${n} other client(s); stop them first`,
      );
  }
}

export async function applyPlan(v3: SQL, plan: CutoverPlan) {
  if (plan.problems.length)
    throw new Error(`the plan has ${plan.problems.length} problem(s)`);
  await v3.begin(async (tx) => {
    const [ex] =
      await tx`SELECT (SELECT count(*) FROM l_users)+(SELECT count(*) FROM mint_quotes)+(SELECT count(*) FROM v1_claims) AS rows`.values();
    if (Number(ex?.[0]) !== 0)
      throw new Error("v3 database already holds users, quotes or claims");
    await tx`INSERT INTO l_users (pubkey,name,mint_url,lock_quote) SELECT pubkey,name,mint_url,false FROM jsonb_to_recordset(${plan.users}::jsonb) AS r(pubkey text,name text,mint_url text)`;
    await tx`INSERT INTO mint_quotes (unit,mint_url,payment_request,quote_id,expires_at,amount,pubkey,state,serialized_zap_request,locked,last_polled_at) SELECT 'sat',mint_url,payment_request,quote_id,expires_at,amount,pubkey,'UNPAID',serialized_zap_request,false,NOW() FROM jsonb_to_recordset(${plan.quotes}::jsonb) AS r(mint_url text,payment_request text,quote_id text,expires_at timestamptz,amount int,pubkey text,serialized_zap_request text)`;
    await tx`INSERT INTO v1_claims (mint_url,quote_id,pubkey,amount,proofs,status) SELECT mint_url,quote_id,pubkey,amount,proofs,'ready' FROM jsonb_to_recordset(${plan.claims}::jsonb) AS r(mint_url text,quote_id text,pubkey text,amount int,proofs jsonb)`;
  });
}

async function audit(plan: CutoverPlan, opPk: string) {
  const mints = new Map<string, C.Mint>();
  const mintFor = (url: string) => {
    const u = http.normalizeMintUrl(url);
    const m = mints.get(u) ?? new C.Mint(u);
    mints.set(u, m);
    return m;
  };
  const states: Record<string, number> = {};
  const errors: string[] = [];
  const unknownKs: string[] = [];
  let [paid, lost, settled] = [0, 0, 0];
  const unspent = { users: 0, operator: 0 };
  for (const q of plan.quotes)
    try {
      const m = mintFor(q.mint_url);
      const { state } = await m.checkMintQuoteBolt11(q.quote_id);
      states[state] = (states[state] ?? 0) + 1;
      if (state === C.MintQuoteState.PAID) paid += 1;
      if (state === C.MintQuoteState.ISSUED && !q.fork_has_proofs) lost += 1;
    } catch (e) {
      errors.push(`tx ${q.fork_transaction_id}: ${describeError(e)}`);
    }
  const byMint = groupBy(plan.claims, (c) => http.normalizeMintUrl(c.mint_url));
  for (const [url, claims] of byMint)
    try {
      const m = mintFor(url);
      const known = new Set((await m.getKeySets()).keysets.map((k) => k.id));
      const proofs = claims.flatMap((c) => c.proofs);
      for (const id of new Set(proofs.map((p) => p.id)))
        if (!known.has(id)) unknownKs.push(`${url} ${id}`);
      const st = new Map<string, C.CheckStateEnum>();
      for (let i = 0; i < proofs.length; i += 100) {
        const res = await m.check({ Ys: proofs.slice(i, i + 100).map(proofY) });
        for (const r of res.states) st.set(r.Y, r.state);
      }
      for (const c of claims) {
        const sts = c.proofs.map((p) => st.get(proofY(p)));
        if (sts.every((s) => s === C.CheckStateEnum.SPENT)) settled += 1;
        const sats = c.proofs
          .filter((_, i) => sts[i] === C.CheckStateEnum.UNSPENT)
          .reduce((t, p) => t + p.amount, 0);
        unspent[c.pubkey === opPk ? "operator" : "users"] += sats;
      }
    } catch (e) {
      errors.push(`checking proofs: ${describeError(e)}`);
    }
  return { states, paid, lost, unspent, settled, unknownKs, errors };
}

if (import.meta.main) {
  const mode = Bun.argv[2];
  if (mode !== "plan" && mode !== "audit" && mode !== "apply") {
    console.error("usage: bun cutover.js <plan|audit|apply>");
    process.exit(2);
  }
  const cfg = http.loadConfig(Bun.env);
  const forkUrl = Bun.env.NPUBCASH_FORK_DATABASE_URL?.trim();
  if (!forkUrl) throw new Error("NPUBCASH_FORK_DATABASE_URL is required");
  const fork = new SQL({ url: forkUrl, max: 1 });
  const v3 = new SQL({ url: cfg.databaseUrl, max: 1 });
  try {
    if (mode === "apply") await assertNoOtherClients(fork, v3);
    const snap = await readFork(fork);
    const plan = buildPlan(snap, cfg.operatorPubkey, cfg.defaultMintUrl);
    const sats = plan.quotes.reduce((t, r) => t + r.amount, 0);
    const op = cfg.operatorPubkey;
    const rev = plan.claims.filter((c) => c.pubkey === op).length;
    console.info(
      `users: ${plan.users.length}, quotes: ${plan.quotes.length} (${sats} sat), claims: ${plan.claims.length - rev} + ${rev} op, problems: ${plan.problems.length}`,
    );
    for (const p of plan.problems) console.info(`  ${p}`);
    if (mode === "audit") {
      C.setGlobalRequestOptions({ requestTimeout: 10_000 });
      console.info(JSON.stringify(await audit(plan, op), null, 2));
    }
    if (mode === "apply") {
      await applyPlan(v3, plan);
      console.info(
        "applied: start npubcash-v3 and npubcash-v1, then switch Caddy",
      );
    }
    if (plan.problems.length) process.exitCode = 1;
  } finally {
    await fork.close();
    await v3.close();
  }
}

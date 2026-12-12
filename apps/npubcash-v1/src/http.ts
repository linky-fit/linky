import * as C from "@cashu/cashu-ts";
import { hexToBytes } from "@noble/hashes/utils.js";
import { Schema as S } from "effect";
import jwt from "jsonwebtoken";
import { nip19, nip98 } from "nostr-tools";
import type { ClaimRow, Database, StoredProof } from "./db";
import type { Minter } from "./minter";

export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const utf8 = new TextEncoder();
const cors = { "Access-Control-Allow-Origin": "*" };

export function loadConfig(env: Record<string, string | undefined>) {
  const get = (k: string) => env[`NPUBCASH_V1_${k}`];
  const req = (k: string) => {
    const v = get(k)?.trim();
    if (!v) throw new Error(`NPUBCASH_V1_${k} is required`);
    return v;
  };
  const int = (k: string, fb: number) => {
    const v = get(k);
    if (v === undefined) return fb;
    const n = Number.parseInt(v, 10);
    if (!Number.isSafeInteger(n) || n <= 0)
      throw new Error(`NPUBCASH_V1_${k} must be > 0`);
    return n;
  };
  const defaultMintUrl = req("MINT_URL");
  if (!URL.canParse(defaultMintUrl))
    throw new Error("NPUBCASH_V1_MINT_URL must be a URL");
  const seedHex = req("SEED").toLowerCase();
  if (!/^(?:[0-9a-f]{2}){32,}$/.test(seedHex))
    throw new Error("NPUBCASH_V1_SEED must be >= 32 hex bytes");
  const operatorPubkey = req("OPERATOR_PUBKEY").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(operatorPubkey))
    throw new Error("NPUBCASH_V1_OPERATOR_PUBKEY must be hex");
  return {
    port: int("PORT", 8788),
    databaseUrl: req("DATABASE_URL"),
    seed: hexToBytes(seedHex),
    jwtSecret: req("JWT_SECRET"),
    defaultMintUrl,
    operatorPubkey,
    workerIntervalMs: int("WORKER_INTERVAL_MS", 5000),
    buildCommitSha: env.BUILD_COMMIT_SHA?.trim().slice(0, 12) || "unknown",
  };
}
export type ServiceConfig = ReturnType<typeof loadConfig>;

export const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: cors });
export const failure = (status: number, message: string) =>
  json(status, { error: true, message });
export const describeError = (e: unknown) =>
  e instanceof Error ? e.message : String(e);
export const normalizeMintUrl = (v: string) => {
  const u = new URL(v.trim());
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
};
export const isValidUsername = (name: string) =>
  /^(?!npub1)[a-z0-9]+$/.test(name) && name.length >= 3;

const feeSats = (name: string) => (name === "satoshi" ? 1_000_000 : 5_000);
const proofY = (p: StoredProof) =>
  C.hashToCurve(utf8.encode(p.secret)).toHex(true);
const opt = S.optional(S.String);
const decMint = S.decodeUnknownSync(S.Struct({ mintUrl: opt }));
const decUser = S.decodeUnknownSync(
  S.Struct({ username: opt, paymentToken: opt }),
);
const decPay = S.decodeUnknownSync(
  S.Struct({
    pubkey: S.String,
    username: S.String,
    quoteId: opt,
    amount: S.optional(S.Number),
  }),
);
const readBody = async <T>(req: Request, dec: (v: unknown) => T) => {
  try {
    return dec(await req.json());
  } catch {
    return null;
  }
};

type Deps = { config: ServiceConfig; db: Database; minter: Minter };

async function getClaim({ db, minter }: Deps, pubkey: string) {
  const byMint = new Map<string, ClaimRow[]>();
  for (const r of await db.readyClaimsOf(pubkey, 100)) {
    const u = normalizeMintUrl(r.mint_url);
    byMint.set(u, [...(byMint.get(u) ?? []), r]);
  }
  const tokens: string[] = [];
  let count = 0;
  let failed = false;
  await Promise.all(
    [...byMint].map(async ([url, rows]) => {
      try {
        const proofs = rows.flatMap((r) => r.proofs ?? []);
        const { states } = await minter
          .mint(url)
          .check({ Ys: proofs.map(proofY) });
        const map = new Map(states.map((s) => [s.Y, s.state]));
        const st = (p: StoredProof) => map.get(proofY(p));
        const unspent = proofs.filter(
          (p) => st(p) === C.CheckStateEnum.UNSPENT,
        );
        await db.markSpent(
          rows.filter((r) =>
            (r.proofs ?? []).every((p) => st(p) === C.CheckStateEnum.SPENT),
          ),
        );
        if (!unspent.length) return;
        count += unspent.length;
        const ps = unspent.map((p) => ({
          ...p,
          amount: C.Amount.from(p.amount),
        }));
        tokens.push(C.getEncodedToken({ mint: url, proofs: ps }));
      } catch (e) {
        failed = true;
        console.warn(
          `[npubcash-v1] checking proofs at ${url}: ${describeError(e)}`,
        );
      }
    }),
  );
  if (!count)
    return failed
      ? failure(502, "Failed to verify claimable proofs")
      : failure(200, "No proofs to claim");
  return json(200, {
    error: false,
    data: {
      ...(tokens.length === 1 ? { token: tokens[0] } : {}),
      tokens,
      count,
    },
  });
}

async function putUsername(
  { config: cfg, db, minter }: Deps,
  pubkey: string,
  body: ReturnType<typeof decUser>,
) {
  const { username, paymentToken } = body;
  if (!username) return failure(400, "Missing parameters");
  const name = username.toLowerCase().trim();
  if (!isValidUsername(name)) return failure(400, "Invalid username");
  if ((await db.user(pubkey))?.name)
    return failure(400, "Username already set");
  if (await db.nameTaken(name))
    return failure(400, "This username is already taken");

  const trackFee = (quote_id: string, amount: number) =>
    db.insertClaim({
      mint_url: cfg.defaultMintUrl,
      quote_id,
      pubkey: cfg.operatorPubkey,
      amount,
      output_amounts: null,
      status: "unpaid",
    });

  if (!paymentToken) {
    const amount = feeSats(name);
    const q = await minter.mint(cfg.defaultMintUrl).createMintQuoteBolt11({
      amount,
      unit: "sat",
      description: "Username fee",
    });
    await trackFee(q.quote, amount);
    const pay = {
      pubkey,
      username: name,
      quoteId: q.quote,
      paymentRequest: q.request,
      amount,
    };
    const data = {
      paymentToken: jwt.sign(pay, cfg.jwtSecret),
      paymentRequest: q.request,
    };
    return json(402, { error: true, message: "Payment required", data });
  }

  let pay: ReturnType<typeof decPay>;
  try {
    pay = decPay(jwt.verify(paymentToken, cfg.jwtSecret));
  } catch {
    return failure(400, "Invalid payment token");
  }
  if (pay.pubkey !== pubkey) return failure(403, "Forbidden!");
  if (!pay.quoteId || !pay.amount) return failure(402, "Invoice unpaid...");
  if (pay.username !== name || pay.amount !== feeSats(name))
    return failure(403, "Forbidden!");

  const key = { mint_url: cfg.defaultMintUrl, quote_id: pay.quoteId };
  await trackFee(pay.quoteId, pay.amount);
  const fee = await db.claim(key);
  if (fee)
    try {
      await minter.advance(fee);
    } catch (e) {
      console.warn(
        `[npubcash-v1] username fee ${key.quote_id}: ${describeError(e)}`,
      );
    }
  if (!(await db.claim(key))?.proofs) return failure(402, "Invoice unpaid...");
  try {
    if (await db.setName(pubkey, name, cfg.defaultMintUrl))
      return json(200, { error: false });
  } catch (e) {
    console.warn(`[npubcash-v1] setting a name: ${describeError(e)}`);
  }
  return failure(500, "Failed to update db");
}

export function createHttpHandler(deps: Deps) {
  const { config: cfg, db } = deps;
  const known = new Set([
    "GET /api/v1/claim",
    "GET /api/v1/info",
    "PUT /api/v1/info/mint",
    "PUT /api/v1/info/username",
  ]);
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname;
    if (req.method === "OPTIONS") {
      const headers = {
        ...cors,
        "Access-Control-Allow-Methods": "GET,HEAD,PUT,PATCH,POST,DELETE",
        "Access-Control-Allow-Headers":
          req.headers.get("access-control-request-headers") ?? "",
        Vary: "Access-Control-Request-Headers",
      };
      return new Response(null, { status: 204, headers });
    }
    if (req.method === "GET" && path === "/health") {
      await db.sql`SELECT 1`;
      return json(200, { ok: true, commit: cfg.buildCommitSha });
    }
    const route = `${req.method} ${path}`;
    if (!known.has(route)) return failure(404, "Not found");

    const host = req.headers.get("host");
    if (!host) return failure(400, "Missing host header");
    const auth = req.headers.get("authorization");
    if (!auth) return failure(401, "Missing Authorization Header");
    const proto =
      req.headers.get("x-forwarded-proto") ??
      new URL(req.url).protocol.slice(0, -1);
    let pubkey: string;
    try {
      const ev = await nip98.unpackEventFromToken(auth);
      await nip98.validateEvent(ev, `${proto}://${host}${path}`, req.method);
      pubkey = ev.pubkey;
    } catch {
      return failure(401, "Invalid Authorization Header");
    }

    try {
      if (route === "GET /api/v1/claim") return await getClaim(deps, pubkey);
      if (route === "GET /api/v1/info") {
        const u = await db.user(pubkey);
        return json(200, {
          username: u ? u.name : null,
          npub: nip19.npubEncode(pubkey),
          mintUrl: u ? u.mint_url : cfg.defaultMintUrl,
        });
      }
      if (route === "PUT /api/v1/info/mint") {
        const body = await readBody(req, decMint);
        const u = body?.mintUrl ? URL.parse(body.mintUrl) : null;
        if (!u || (u.protocol !== "http:" && u.protocol !== "https:"))
          return failure(400, "Invalid URL");
        await db.setMint(pubkey, u.toString());
        return new Response(null, { status: 204, headers: cors });
      }
      const body = await readBody(req, decUser);
      return body
        ? await putUsername(deps, pubkey, body)
        : failure(400, "Missing parameters");
    } catch (e) {
      console.error(`[npubcash-v1] ${route}: ${describeError(e)}`);
      return failure(500, "Something went wrong...");
    }
  };
}

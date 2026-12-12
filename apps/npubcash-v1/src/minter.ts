import * as C from "@cashu/cashu-ts";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { ClaimRow, Database, PaidQuote, StoredProof } from "./db";

const SECP256K1_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const utf8 = new TextEncoder();
type Signed = readonly [C.OutputData, C.SerializedBlindedSignature];
export const describeError = (e: unknown) =>
  e instanceof C.MintOperationError
    ? `mint error ${e.code}`
    : "operation failed";

// Keyset id is omitted from derivation so keyset rotation cannot strand NUT-09 restores.
export function deriveOutputs(
  seed: Uint8Array,
  mintUrl: string,
  quoteId: string,
  amounts: readonly number[],
  keysetId: string,
) {
  const der = (dom: "secret" | "blinding", i: number) => {
    const msg = utf8.encode(JSON.stringify([dom, mintUrl, quoteId, i]));
    return bytesToHex(hmac(sha256, seed, msg));
  };
  return amounts.map((amt, i) => {
    const secret = utf8.encode(der("secret", i));
    const blind = BigInt(`0x${der("blinding", i)}`) % SECP256K1_ORDER;
    const { B_, r } = C.blindMessage(secret, blind);
    const bm = { amount: C.Amount.from(amt), B_: B_.toHex(true), id: keysetId };
    return new C.OutputData(bm, r, secret);
  });
}

export function createMinter(db: Database, seed: Uint8Array) {
  const mints = new Map<string, C.Mint>();
  const keysets = new Map<string, C.HasKeysetKeys>();
  const restoreOk = new Map<string, boolean>();
  const mint = (url: string) => {
    let m = mints.get(url);
    if (!m) mints.set(url, (m = new C.Mint(url)));
    return m;
  };
  const keyset = async (url: string, id: string) => {
    const k = `${url} ${id}`;
    let ks = keysets.get(k);
    if (!ks) {
      const keys = (await mint(url).getKeys(id)).keysets.find(
        (c) => c.id === id,
      )?.keys;
      if (!keys) throw new Error(`${url} has no keys for keyset ${id}`);
      keysets.set(k, (ks = { id, keys }));
    }
    return ks;
  };
  const activeKeyset = async (url: string) => {
    const [best] = (await mint(url).getKeySets()).keysets
      .filter((k) => k.active && k.unit === "sat")
      .sort((a, b) => (a.input_fee_ppk ?? 0) - (b.input_fee_ppk ?? 0));
    if (!best) throw new Error(`${url} has no active sat keyset`);
    return keyset(url, best.id);
  };
  const toProofs = (
    url: string,
    signed: readonly Signed[],
  ): Promise<StoredProof[]> =>
    Promise.all(
      signed.map(async ([out, sig]) => {
        const {
          id,
          amount,
          secret,
          C: point,
        } = out.toProof(sig, await keyset(url, sig.id));
        return {
          id,
          amount: C.Amount.from(amount).toNumber(),
          secret,
          C: point,
        };
      }),
    );

  async function finishMinting(row: ClaimRow) {
    const { mint_url: url, quote_id: qid } = row;
    const m = mint(url);
    const ks = await activeKeyset(url);
    const amounts =
      row.output_amounts ??
      (await db.fixOutputAmounts(
        row,
        C.splitAmount(row.amount, ks.keys).map((p) => p.toNumber()),
      ));
    const outs = deriveOutputs(seed, url, qid, amounts, ks.id);
    const outputs = outs.map((o) => o.blindedMessage);
    const store = async (signed: Signed[]) => {
      if (
        signed.length !== outs.length ||
        signed.some(
          ([out, sig]) =>
            C.Amount.from(sig.amount).toNumber() !==
            out.blindedMessage.amount.toNumber(),
        )
      )
        throw new Error("Incomplete or mismatched mint signatures");
      await db.storeProofs(row, await toProofs(url, signed));
    };
    let ok = restoreOk.get(url);
    if (ok === undefined) {
      ok = (await m.getInfo()).nuts["9"]?.supported === true;
      restoreOk.set(url, ok);
    }
    if (ok) {
      const res = await m.restore({ outputs });
      const byB = new Map(outs.map((o) => [o.blindedMessage.B_, o]));
      const signed = res.outputs.map((r, i): Signed => {
        const o = byB.get(r.B_);
        const sig = res.signatures[i];
        if (!o || !sig) throw new Error("Unexpected restore output");
        byB.delete(r.B_);
        return [o, sig];
      });
      if (signed.length) return store(signed);
    }
    const q = await m.checkMintQuoteBolt11(qid);
    if (q.state === C.MintQuoteState.ISSUED)
      return void (await db.moveClaim(row, "minting", "issued_elsewhere"));
    if (q.state !== C.MintQuoteState.PAID) return;
    try {
      const { signatures } = await m.mintBolt11({ quote: qid, outputs });
      const signed = outs.flatMap((o, i): Signed[] =>
        signatures[i] ? [[o, signatures[i]]] : [],
      );
      await store(signed);
    } catch (err) {
      if (err instanceof C.MintOperationError && err.code === 20007)
        return void (await db.moveClaim(row, "minting", "expired"));
      throw err;
    }
  }

  return {
    mint,
    async startClaim(quote: PaidQuote) {
      const row = await db.insertClaim({
        ...quote,
        output_amounts: null,
        status: "minting",
      });
      if (row) await finishMinting(row);
    },
    async advance(row: ClaimRow) {
      if (row.status === "minting") return finishMinting(row);
      if (row.status !== "unpaid") return;
      const q = await mint(row.mint_url).checkMintQuoteBolt11(row.quote_id);
      if (q.state === C.MintQuoteState.ISSUED)
        await db.moveClaim(row, "unpaid", "issued_elsewhere");
      else if (q.state === C.MintQuoteState.PAID) {
        if (await db.moveClaim(row, "unpaid", "minting"))
          await finishMinting({ ...row, status: "minting" });
      } else if (q.expiry !== null && q.expiry * 1000 < Date.now())
        await db.deleteUnpaidClaim(row);
    },
  };
}
export type Minter = ReturnType<typeof createMinter>;

export async function runWorkerTick(db: Database, minter: Minter) {
  const run = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      console.warn(`[npubcash-v1] ${label}: ${describeError(e)}`);
    }
  };
  const adv = (r: ClaimRow) =>
    run(`${r.status} claim`, () => minter.advance(r));
  for (const r of await db.claimsWithStatus("minting")) await adv(r);
  for (const q of await db.unclaimedPaidQuotes(20))
    await run("paid quote", () => minter.startClaim(q));
  for (const r of await db.claimsWithStatus("unpaid")) await adv(r);
}

export function startWorker(db: Database, minter: Minter, intervalMs: number) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = Promise.resolve();
  const loop = () => {
    running = runWorkerTick(db, minter)
      .catch((e: unknown) =>
        console.error(`[npubcash-v1] worker tick: ${describeError(e)}`),
      )
      .finally(() => {
        if (!stopped) timer = setTimeout(loop, intervalMs);
      });
  };
  loop();
  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}

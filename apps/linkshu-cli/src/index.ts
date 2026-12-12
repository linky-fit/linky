#!/usr/bin/env bun
import * as L from "@linky-fit/linkshu";
import { Effect, Layer, Result, Schema, SchemaIssue, Stream } from "effect";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { fileStores } from "./stores";

const DEFAULT_MINT = "http://localhost:3338";
const USAGE = `usage: linkshu [--data-dir <path>] [--mint <url>] [--verbose] [--help] <cmd> [arg]
commands: balance | topup [amount] | receive [token] | send <amount> | melt [invoice] | restore
env: LINKSHU_DATA_DIR (~/.linkshu), LINKSHU_MINT_URL (${DEFAULT_MINT}), LINKSHU_SEED (128 hex)`;

class UsageError extends Error {}
const log = console.log;
const decAmount = Schema.decodeUnknownOption(L.Amount);
const decInvoice = Schema.decodeUnknownOption(L.Bolt11Invoice);
const reqOp = (ops: readonly string[], name: string) => {
  if (ops[0] === undefined) throw new UsageError(`missing <${name}>`);
  return ops[0];
};
const reqAmount = (ops: readonly string[]) => {
  const raw = reqOp(ops, "amount");
  const a = decAmount(Number(raw));
  if (a._tag === "None") throw new UsageError(`invalid amount "${raw}"`);
  return a.value;
};
const reqInvoice = (ops: readonly string[]) => {
  const inv = decInvoice(reqOp(ops, "invoice"));
  if (inv._tag === "None")
    throw new UsageError("invoice must be bolt11 (ln...)");
  return inv.value;
};
const fmtPaid = (r: {
  paidAmount: number;
  feePaid: number;
  changeAmount: number;
}) =>
  `paid     ${r.paidAmount} sat  fee ${r.feePaid} sat  change ${r.changeAmount} sat`;

const summarize = Effect.gen(function* () {
  const tokens = yield* L.Tokens;
  const b = yield* tokens.balances;
  log(`balance  ${b.total} sat  (spendable ${b.spendable} sat)`);
  for (const x of b.perMint) log(`  ${x.mint}  ${x.amount} sat`);
  for (const p of yield* tokens.unspentProofs)
    if (p.state !== "available")
      log(`  ${p.state.padEnd(12)} ${p.amount} sat  proof ${p.id}`);
  for (const op of yield* tokens.operations)
    if (op.status === "pending" || op.status === "issued")
      log(
        `  ${op.kind.padEnd(8)} ${op.status.padEnd(8)} ${op.amount} sat  ${op.id}`,
      );
});

function buildCommand(
  name: string,
  ops: readonly string[],
  mint: L.MintUrl,
): Effect.Effect<void, { readonly _tag: string }, L.LinkshuServices> {
  if (name === "balance") return summarize;
  if (name === "topup") {
    const amount = ops.length ? reqAmount(ops) : null;
    return Effect.scoped(
      Effect.gen(function* () {
        const svc = yield* L.Topup;
        if (amount === null) {
          const hs = yield* svc.resumePending();
          if (!hs.length) return log("no pending topups");
          for (const h of hs) {
            log(`resuming ${h.quote.quoteId} (${h.quote.amount} sat)`);
            log(`minted   ${(yield* h.result).amount} sat`);
          }
          return;
        }
        const h = yield* svc.start(new L.TopupDraft({ mint, amount }));
        log(
          `quote    ${h.quote.quoteId}\ninvoice  ${h.quote.invoice}\nwaiting for the invoice to be paid…`,
        );
        log(`minted   ${(yield* h.result).amount} sat`);
      }),
    );
  }
  if (name === "receive" && ops.length) {
    const text = reqOp(ops, "token");
    return Effect.gen(function* () {
      const r = yield* (yield* L.Receive).receive(new L.ReceiveDraft({ text }));
      log(`received ${r.amount} ${r.unit} from ${r.mint}`);
    }).pipe(
      Effect.catchTag("ReceiveDeferred", ({ amount, mint: m }) =>
        Effect.sync(() => {
          const u = L.parseTokenText(text)?.unit ?? "sat";
          log(
            `kept     ${amount} ${u} until ${m} can be used; run "receive" without a token to retry`,
          );
        }),
      ),
    );
  }
  const amount = name === "send" ? reqAmount(ops) : null;
  const invoice = name === "melt" && ops.length ? reqInvoice(ops) : null;
  if (!["receive", "send", "melt", "restore"].includes(name))
    throw new UsageError(`unknown command "${name}"`);
  return Effect.gen(function* () {
    if (name === "receive") {
      const rs = yield* (yield* L.Receive).resumeDeferred();
      if (!rs.length) return log("no deferred receives");
      for (const r of rs)
        log(
          r.receipt
            ? `received ${r.receipt.amount} ${r.receipt.unit} from ${r.receipt.mint}`
            : `${r.status.padEnd(8)} ${r.amount} ${r.unit} from ${r.mint}  ${r.operationId}`,
        );
    } else if (name === "send" && amount !== null) {
      const draft = new L.SendDraft({ mint, amount, produceAs: "issued" });
      const r = yield* (yield* L.Send).send(draft);
      log(
        `sent     ${r.amount} sat  change ${r.changeAmount} sat  fee ${r.feePaid} sat\n${r.tokenText}`,
      );
    } else if (name === "melt") {
      const svc = yield* L.Melt;
      if (invoice === null) {
        const rs = yield* svc.resumePending;
        if (!rs.length) return log("no pending melts");
        for (const r of rs)
          log(
            r.receipt
              ? fmtPaid(r.receipt)
              : `${r.status.padEnd(8)} ${r.quoteId} (${r.amount} sat)`,
          );
      } else {
        const draft = new L.MeltDraft({ mint, invoice });
        const q = yield* svc.quote(draft);
        log(`quote    ${q.amount} sat + ${q.feeReserve} sat reserved`);
        log(fmtPaid(yield* svc.melt(draft)));
      }
    } else {
      const r = yield* (yield* L.Restore).restore(
        new L.RestoreDraft({ mints: [mint] }),
      );
      log(
        `restored ${r.restoredAmount} sat as ${r.restoredProofs} proofs\nscanned  ${r.scannedMints.join(", ") || "nothing"}`,
      );
      if (r.unavailableMints.length)
        log(`offline  ${r.unavailableMints.join(", ")}`);
      yield* summarize;
    }
  });
}

function loadSeed(dir: string) {
  const parse = (val: string, origin: string) => {
    const hex = val.trim().toLowerCase();
    if (!/^[0-9a-f]{128}$/.test(hex))
      throw new Error(`${origin} must hold 128 hex characters`);
    return L.Bip39Seed.make(new Uint8Array(Buffer.from(hex, "hex")));
  };
  const env = process.env["LINKSHU_SEED"];
  if (env?.trim())
    return { seed: parse(env, "LINKSHU_SEED"), source: "LINKSHU_SEED" };
  const p = path.join(dir, "seed.hex");
  const read = () => ({
    seed: parse(fs.readFileSync(p, "utf8"), p),
    source: p,
  });
  if (fs.existsSync(p)) return read();
  const gen = crypto.getRandomValues(new Uint8Array(64));
  try {
    fs.writeFileSync(p, `${Buffer.from(gen).toString("hex")}\n`, {
      mode: 0o600,
      flag: "wx",
    });
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "EEXIST")
      return read();
    throw err;
  }
  return { seed: L.Bip39Seed.make(gen), source: `${p} (generated)` };
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        "data-dir": { type: "string" },
        mint: { type: "string" },
        verbose: { type: "boolean" },
        help: { type: "boolean" },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const { values: opts, positionals: ops } = parsed;
  if (!ops[0] || opts.help) return log(USAGE);
  const dir = path.resolve(
    opts["data-dir"] ??
      process.env["LINKSHU_DATA_DIR"] ??
      path.join(os.homedir(), ".linkshu"),
  );
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const rawMint = opts.mint ?? process.env["LINKSHU_MINT_URL"] ?? DEFAULT_MINT;
  const mint = L.parseMintUrl(rawMint);
  if (!mint) throw new UsageError(`not a mint url: "${rawMint}"`);
  const { seed, source } = loadSeed(dir);
  if (opts.verbose)
    console.error(`[linkshu] data ${dir}  mint ${mint}  seed ${source}`);
  const inspector = Layer.succeed(L.Inspector, {
    emit: (build) => {
      try {
        const { _tag, ...fields } = build();
        process.stderr.write(`[linkshu] ${_tag} ${JSON.stringify(fields)}\n`);
      } catch (err) {
        console.warn("linkshu inspector emission failed", err);
      }
    },
    events: Stream.empty,
  });
  const env = {
    bip39Seed: seed,
    ...fileStores(dir),
    ...(opts.verbose ? { inspector } : {}),
  };
  const outcome = await L.runLinkshu(
    env,
    Effect.result(buildCommand(ops[0], ops.slice(1), mint)),
  );
  if (Result.isFailure(outcome)) {
    const f = outcome.failure;
    const fields = JSON.stringify(f, (k: string, v: unknown) =>
      k === "_tag" ? undefined : v,
    );
    console.error(
      `error: ${!fields || fields === "{}" ? f._tag : `${f._tag} ${fields}`}`,
    );
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  if (err instanceof UsageError)
    console.error(`error: ${err.message}\n\n${USAGE}`);
  else if (err instanceof Error && SchemaIssue.isIssue(err.cause))
    console.error(
      `${err.message}: ${SchemaIssue.makeFormatterDefault()(err.cause)}`,
    );
  else console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

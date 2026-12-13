import * as C from "@cashu/cashu-ts";
import { Effect, Layer } from "effect";
import * as S from "../../src";
import { toNewProofs } from "../../src/internal/core";
import { allProofs } from "../../src/testing/harness";

export const mintUrl = S.MintUrl.make(
  process.env.LINKSHU_MINT_URL ?? "http://localhost:3338",
);
export const targetMintUrl = S.MintUrl.make(
  process.env.LINKSHU_TARGET_MINT_URL ?? "http://localhost:3339",
);
export const INPUT_FEE_PPK = 100;
export const inputFee = (n: number) => Math.ceil((n * INPUT_FEE_PPK) / 1000);
export const randomSeed = () =>
  S.Bip39Seed.make(crypto.getRandomValues(new Uint8Array(64)));
export const loadMintWallet = async (mint = mintUrl) => {
  const w = new C.Wallet(new C.Mint(mint), { unit: "sat" });
  await w.loadMint();
  return w;
};
export const fundProofs = async (
  amt: number,
  mint = mintUrl,
): Promise<C.Proof[]> => {
  const w = await loadMintWallet(mint);
  return w.mintProofsBolt11(
    amt,
    await w.createMintQuoteBolt11(amt),
    undefined,
    { type: "random" },
  );
};
export const tokenOf = (proofs: C.Proof[], mint: S.MintUrl = mintUrl) =>
  C.getEncodedToken({ mint, unit: "sat", proofs });
export const fundToken = async (amt: number, mint = mintUrl) =>
  tokenOf(await fundProofs(amt, mint), mint);
export const invoiceFor = async (amt: number) =>
  S.Bolt11Invoice.make(
    (await (await loadMintWallet(targetMintUrl)).createMintQuoteBolt11(amt))
      .request,
  );
export const claimExternally = async (tokenText: string) => {
  await (
    await loadMintWallet()
  ).receive(tokenText, undefined, { type: "random" });
};
export const availableTotalOf = (ps: ReadonlyArray<S.StoredProof>) =>
  ps.filter((p) => p.state === "available").reduce((s, p) => s + p.amount, 0);
export const toCashuProofs = (ps: ReadonlyArray<S.StoredProof>): C.Proof[] =>
  ps.map((p) => ({
    id: p.keysetId,
    amount: C.Amount.from(p.amount),
    secret: p.secret,
    C: p.C,
  }));
export const availableRowsOf = (ps: C.Proof[]): ReadonlyArray<S.NewProof> => {
  const rows = toNewProofs(
    ps,
    mintUrl,
    S.CurrencyUnit.make("sat"),
    "available",
    null,
  );
  if (!rows) throw new Error("malformed mint proofs");
  return rows;
};
export const pendingOperations = (
  store: S.OperationStoreService,
  kind: S.OperationKind,
) =>
  Effect.runPromise(
    Effect.map(store.loadAll, (ops) =>
      ops.filter((o) => o.kind === kind && o.status === "pending"),
    ),
  );
export const durableStorage = () => {
  const [kv, proofs, operations] = [
    S.makeInMemoryKeyValueStore(),
    S.makeInMemoryProofStore(),
    S.makeInMemoryOperationStore(),
  ];
  return {
    kv,
    proofs,
    operations,
    layers: {
      keyValueStore: Layer.succeed(S.KeyValueStore, kv),
      proofStore: Layer.succeed(S.ProofStore, proofs),
      operationStore: Layer.succeed(S.OperationStore, operations),
    },
  };
};
export const rcv = (text: string) =>
  Effect.flatMap(S.Receive, (r) => r.receive(new S.ReceiveDraft({ text })));
export const snd = (
  amount: number,
  produceAs: "issued" | "pending" = "issued",
  lockTo?: ReturnType<typeof S.parseP2pkPubkey>,
) =>
  Effect.flatMap(S.Send, (s) =>
    s.send(
      new S.SendDraft({
        mint: mintUrl,
        amount: S.Amount.make(amount),
        produceAs,
        ...(lockTo ? { lockTo } : {}),
      }),
    ),
  );
export const receiveOnce = (seed: S.Bip39Seed, text: string) =>
  S.runLinkshu(
    { bip39Seed: seed },
    Effect.gen(function* () {
      return { receipt: yield* rcv(text), proofs: yield* allProofs };
    }),
  );

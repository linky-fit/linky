import type { OutputDataLike } from "@cashu/cashu-ts";
import { Effect } from "effect";
import { MintRejected } from "../domain/errors";
import type { MintUnreachable } from "../domain/errors";
import type { MintUrl } from "../domain/primitives";
import { classifyMintError } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import type { Proof } from "../token/domain";
import { toDomainProofs } from "../token/internal/cashuProofs";

/** The proofs of those `outputs` the mint has signed (NUT-09), in their order. */
export const restoreOutputs = (
  wallet: LoadedWallet,
  mint: MintUrl,
  outputs: ReadonlyArray<OutputDataLike>,
): Effect.Effect<ReadonlyArray<Proof>, MintUnreachable | MintRejected> =>
  Effect.gen(function* () {
    const restored = yield* Effect.tryPromise({
      try: () =>
        wallet.mint.restore({
          outputs: outputs.map((output) => output.blindedMessage),
        }),
      catch: (error) => classifyMintError(mint, error),
    });
    const signatureOf = new Map(
      restored.outputs.map((output, index) => [
        output.B_,
        restored.signatures[index],
      ]),
    );
    const signed = yield* Effect.tryPromise({
      try: async () => {
        const proofs = [];
        for (const output of outputs) {
          const signature = signatureOf.get(output.blindedMessage.B_);
          if (signature === undefined) continue;
          const keyset = await wallet.keyChain.ensureKeysetKeys(signature.id);
          proofs.push(output.toProof(signature, keyset));
        }
        return proofs;
      },
      catch: (error) => classifyMintError(mint, error),
    });
    return (
      toDomainProofs(signed) ??
      (yield* new MintRejected({
        mint,
        code: null,
        detail: "mint returned malformed proofs from the restore",
      }))
    );
  });

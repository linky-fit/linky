import {
  CTSError,
  deriveSecretAndBlindingFactor,
  type Mint,
  type Proof,
  type RequestFn,
  type Wallet,
} from "@cashu/cashu-ts";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  createFastDeterministicOutput,
  makeFastOutputDataCreator,
} from "../../internal/fastBlind";
import { withoutVerifiedDleqs } from "../../internal/fastUnblind";
import {
  fastHashToCurve,
  nativeSecp256k1,
} from "../../internal/nativeSecp256k1";

const WALLET_LOAD_TIMEOUT_MS = 15_000;
const KNOWN_KEYSET_ID = /^0[01][0-9a-f]+$/;

/** cashu-ts 4.9 and later take the limit from the mint; before it was 100. */
const maxStatesPerRequest = (wallet: Wallet): number => {
  const limit: unknown = Reflect.get(wallet, "maxArrayLength");
  return typeof limit === "number" ? limit : 100;
};

interface LoadWalletArgs {
  Mint: typeof Mint;
  Wallet: typeof Wallet;
  bip39seed?: Uint8Array;
  mintUrl: string;
  unit?: string | null;
  timeoutMs?: number;
}

const loadTimeoutError = (timeoutMs: number): Error => {
  const error = new Error(`mint load timed out after ${timeoutMs} ms`);
  error.name = "TimeoutError";
  return error;
};

/**
 * Wraps cashu-ts's default Mint transport with `signal` so loadMint keeps all
 * SDK parsing and error types (JSONInt, RateLimitError, MintOperationError)
 * while aborting in-flight GETs on timeout or sibling failure.
 */
const abortableRequestFor = (
  mint: Mint,
  signal: AbortSignal,
): RequestFn | undefined => {
  const defaultRequest: unknown = Reflect.get(mint, "_request");
  if (typeof defaultRequest !== "function") return undefined;
  return (options) =>
    Reflect.apply(defaultRequest, mint, [{ ...options, signal }]);
};

export type WalletWithProbe = Wallet & {
  secretAt?: (keysetId: string, counter: number) => string;
  probeLastSignedCounter?: (
    start: number,
    count: number,
    keysetId: string,
  ) => Promise<number | null>;
};

export const loadWallet = async (
  args: LoadWalletArgs,
): Promise<WalletWithProbe> => {
  const options: NonNullable<ConstructorParameters<typeof Wallet>[1]> = {};
  const unit = args.unit?.trim();
  if (unit) options.unit = unit;
  if (args.bip39seed !== undefined) options.bip39seed = args.bip39seed;
  const fastCreator = makeFastOutputDataCreator();
  if (fastCreator !== undefined) options.outputDataCreator = fastCreator;
  const mint = new args.Mint(args.mintUrl);
  const wallet: WalletWithProbe = new args.Wallet(mint, options);
  const loadMint = wallet.loadMint.bind(wallet);
  // cashu-ts keeps a rotated-out keyset bound, whose swaps the mint refuses.
  wallet.loadMint = async (forceRefresh) => {
    await loadMint(forceRefresh);
    if (forceRefresh === true)
      wallet.bindKeyset(wallet.keyChain.getCheapestKeyset().id);
  };
  const native = nativeSecp256k1();
  if (native !== null) {
    const prepare = wallet.prepareSwapToReceive.bind(wallet);
    wallet.prepareSwapToReceive = async (token, config, outputType) =>
      prepare(
        typeof token === "string" && config?.requireDleq !== true
          ? withoutVerifiedDleqs(native, wallet.decodeToken(token), (id) =>
              wallet.keyChain.getKeyset(id),
            )
          : token,
        config,
        outputType,
      );
    const check = wallet.checkProofsStates.bind(wallet);
    // cashu-ts's own check hashes every secret in plain JS. It still gets
    // what it may split or refuse: large sets and unknown keyset versions.
    wallet.checkProofsStates = async (
      proofs: Array<Pick<Proof, "secret"> & { readonly id?: string }>,
    ) => {
      if (
        proofs.length > maxStatesPerRequest(wallet) ||
        !proofs.every(({ id }) => KNOWN_KEYSET_ID.test(id ?? ""))
      )
        return check(proofs);
      const Ys = proofs.map(({ secret }) =>
        fastHashToCurve(native, utf8ToBytes(secret)).toHex(true),
      );
      const { states } = await mint.check({ Ys });
      const stateByY = new Map(states.map((state) => [state.Y, state]));
      return Ys.map((Y) => {
        const state = stateByY.get(Y);
        if (state === undefined)
          throw new CTSError("Could not find state for proof with Y: " + Y);
        return state;
      });
    };
  }
  const seed = args.bip39seed;
  if (seed !== undefined) {
    wallet.secretAt = (keysetId, counter) =>
      bytesToHex(deriveSecretAndBlindingFactor(seed, keysetId, counter).secret);
  }
  const probeLastSignedCounter =
    seed !== undefined && typeof mint.restore === "function"
      ? async (start: number, count: number, keysetId: string) => {
          const outputs = Array.from(
            { length: count },
            (_, offset) =>
              createFastDeterministicOutput(0, seed, start + offset, keysetId)
                .blindedMessage,
          );
          const { outputs: signed } = await mint.restore({ outputs });
          if (signed.length === 0) return null;
          const signedSet = new Set(signed.map((item) => item.B_));
          for (let offset = count - 1; offset >= 0; offset -= 1) {
            const candidate = outputs[offset];
            if (candidate !== undefined && signedSet.has(candidate.B_)) {
              return start + offset;
            }
          }
          return null;
        }
      : undefined;
  if (probeLastSignedCounter !== undefined)
    wallet.probeLastSignedCounter = probeLastSignedCounter;

  const timeoutMs = args.timeoutMs ?? WALLET_LOAD_TIMEOUT_MS;
  const controller = new AbortController();
  const loadRequest = abortableRequestFor(mint, controller.signal);
  if (loadRequest !== undefined) {
    const protoGetInfo = mint.getInfo.bind(mint);
    const protoGetKeySets = mint.getKeySets.bind(mint);
    const protoGetKeys = mint.getKeys.bind(mint);
    mint.getInfo = (customRequest) =>
      protoGetInfo(customRequest ?? loadRequest);
    mint.getKeySets = (customRequest) =>
      protoGetKeySets(customRequest ?? loadRequest);
    mint.getKeys = (keysetId, mintUrl, customRequest) =>
      protoGetKeys(keysetId, mintUrl, customRequest ?? loadRequest);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const loading = wallet.loadMint();
    // Avoid an unhandled rejection if a stubbed loadMint ignores the abort signal.
    loading.catch(() => {});
    await Promise.race([
      loading,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeout = loadTimeoutError(timeoutMs);
          controller.abort(timeout);
          reject(timeout);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
    Reflect.deleteProperty(mint, "getInfo");
    Reflect.deleteProperty(mint, "getKeySets");
    Reflect.deleteProperty(mint, "getKeys");
  }
  return wallet;
};

import {
  createSlip39Share,
  deriveCashuMnemonicFromMasterSecret,
  deriveOwnerMnemonicsFromMasterSecret,
  IdentityProvider,
  MasterSecretProvider,
  parseOwnerLaneIndex,
  parseSlip39Share,
  recoverMasterSecretFromSlip39Share,
  type MasterSecret,
  type OwnerRole,
} from "@linky-fit/identity";
import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { Effect, Layer } from "effect";

export interface EvoluOwnerMnemonicRequest {
  readonly index?: number;
  readonly role: OwnerRole;
}

const pendingOwnerRequests = new Map<
  string,
  Array<{
    readonly index: number;
    readonly resolve: (mnemonic: string | null) => void;
    readonly role: OwnerRole;
  }>
>();

let lastRecovery: {
  readonly rawText: string;
  readonly masterSecret: Promise<MasterSecret>;
} | null = null;

const recoverMasterSecret = (rawText: string): Promise<MasterSecret> => {
  if (lastRecovery?.rawText !== rawText) {
    lastRecovery = {
      rawText,
      masterSecret: Effect.runPromise(
        parseSlip39Share(rawText).pipe(
          Effect.flatMap(recoverMasterSecretFromSlip39Share),
        ),
      ),
    };
  }
  return lastRecovery.masterSecret;
};

export const forgetRecoveredMasterSecret = (): void => {
  lastRecovery = null;
};

export const deriveNostrKeysFromSlip39 = async (
  rawText: string,
): Promise<{ npub: string; nsec: string } | null> => {
  try {
    const masterSecret = await recoverMasterSecret(rawText);
    const identity = await Effect.runPromise(
      Effect.provide(
        IdentityProvider,
        Layer.provide(
          IdentityProvider.layer,
          Layer.succeed(MasterSecretProvider, masterSecret),
        ),
      ),
    );
    return {
      npub: encodeNpub(identity.nostrPublicKey),
      nsec: encodeNsec(identity.nostrSigningKey),
    };
  } catch {
    return null;
  }
};

export const createSlip39Seed = (): Promise<string | null> =>
  Effect.runPromise(createSlip39Share()).catch(() => null);

export const deriveCashuBip85MnemonicFromSlip39 = async (
  rawText: string,
): Promise<string | null> => {
  try {
    const masterSecret = await recoverMasterSecret(rawText);
    return await Effect.runPromise(
      deriveCashuMnemonicFromMasterSecret(masterSecret),
    );
  } catch {
    return null;
  }
};

export const deriveEvoluOwnerMnemonicsFromSlip39 = async (
  rawText: string,
  requests: ReadonlyArray<EvoluOwnerMnemonicRequest>,
): Promise<ReadonlyArray<string> | null> => {
  try {
    const masterSecret = await recoverMasterSecret(rawText);
    return await Effect.runPromise(
      Effect.forEach(requests, (req) =>
        Effect.map(parseOwnerLaneIndex(req.index ?? 0), (index) => ({
          index,
          role: req.role,
        })),
      ).pipe(
        Effect.flatMap((parsed) =>
          deriveOwnerMnemonicsFromMasterSecret(masterSecret, parsed),
        ),
      ),
    );
  } catch {
    return null;
  }
};

export const deriveEvoluOwnerMnemonicFromSlip39 = (
  rawText: string,
  role: OwnerRole,
  index = 0,
): Promise<string | null> =>
  new Promise((resolve) => {
    const pending = pendingOwnerRequests.get(rawText);
    const req = { index, resolve, role };
    if (pending) {
      pending.push(req);
      return;
    }
    pendingOwnerRequests.set(rawText, [req]);
    globalThis.queueMicrotask(() => {
      const batch = pendingOwnerRequests.get(rawText);
      if (!batch) return;
      pendingOwnerRequests.delete(rawText);
      void deriveEvoluOwnerMnemonicsFromSlip39(
        rawText,
        batch.map(({ index: i, role: r }) => ({ index: i, role: r })),
      ).then((mnemonics) => {
        batch.forEach((entry, i) => entry.resolve(mnemonics?.[i] ?? null));
      });
    });
  });

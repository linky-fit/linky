import { Context, Layer } from "effect";
import { NostrSecretKey, Pubkey } from "../domain/primitives";
import { secp256k1PublicKey } from "../internal/secp256k1";

export interface LinkstrIdentityService {
  readonly pubkey: Pubkey;
  readonly secretKey: NostrSecretKey;
}

/** Returns a signature for the exact serialized event, and NIP-44 v2 payloads. */
export interface ExternalSigner {
  readonly pubkey: Pubkey;
  readonly signEvent: (eventJson: string) => Promise<string>;
  readonly encrypt: (peer: Pubkey, plaintext: string) => Promise<string>;
  readonly decrypt: (peer: Pubkey, ciphertext: string) => Promise<string>;
}

export type SigningIdentity = LinkstrIdentityService | ExternalSigner;
export type SigningCredentials =
  | { readonly secretKey: NostrSecretKey; readonly signer?: never }
  | { readonly signer: ExternalSigner; readonly secretKey?: never };

export class LinkstrIdentity extends Context.Service<
  LinkstrIdentity,
  SigningIdentity
>()("linkstr/LinkstrIdentity") {
  static fromSecretKey(
    secretKey: NostrSecretKey,
  ): Layer.Layer<LinkstrIdentity> {
    return Layer.sync(LinkstrIdentity, () => ({
      pubkey: Pubkey.make(secp256k1PublicKey(secretKey)),
      secretKey,
    }));
  }
}

import { Context, Layer } from "effect";
import { NostrSecretKey, Pubkey } from "../domain/primitives";
import { secp256k1PublicKey } from "../internal/secp256k1";

export interface LinkstrIdentityService {
  readonly pubkey: Pubkey;
  readonly secretKey: NostrSecretKey;
}

export class LinkstrIdentity extends Context.Service<
  LinkstrIdentity,
  LinkstrIdentityService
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

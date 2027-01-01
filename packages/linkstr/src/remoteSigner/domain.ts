import { Schema } from "effect";
import { Pubkey, UnixSeconds } from "../domain/primitives";
import type { RelayUrl } from "../domain/primitives";
import { NostrTags } from "../internal/nostrEvent";

/** The event a client asks the user to sign, exactly as it will be signed. */
export const SignerEventTemplate = Schema.Struct({
  kind: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65535 })),
  content: Schema.String,
  tags: NostrTags,
  // The last second a JavaScript Date can show the user.
  created_at: UnixSeconds.check(Schema.isLessThanOrEqualTo(8_640_000_000_000)),
});
export type SignerEventTemplate = typeof SignerEventTemplate.Type;

export const SIGNER_CIPHER_METHODS = [
  "nip04_encrypt",
  "nip04_decrypt",
  "nip44_encrypt",
  "nip44_decrypt",
] as const;
export type SignerCipherMethod = (typeof SIGNER_CIPHER_METHODS)[number];

/** A request that uses the identity's key, so the user or a grant must allow it. */
export type SignerRequest =
  | { readonly method: "sign_event"; readonly template: SignerEventTemplate }
  | {
      readonly method: SignerCipherMethod;
      readonly peer: Pubkey;
      readonly text: string;
    };

/** What a client says about itself; unverified, for display only. */
export const SignerClientMetadata = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
});
export type SignerClientMetadata = typeof SignerClientMetadata.Type;

/** One client the user connected. `id` derives the key Linkstr answers it with. */
export interface SignerConnection {
  /** Random and unique per connection, `newSignerConnectionId()`. */
  readonly id: string;
  readonly clientPubkey: Pubkey;
  readonly relays: ReadonlyArray<RelayUrl>;
}

/**
 * `refuse` only when the user said no. `ignore` sends the client nothing, so
 * the user can still answer on another device.
 */
export type SignerDecision = "allow" | "refuse" | "ignore";

/**
 * Asks a grant or the user; a rejection counts as `ignore`. `signal` aborts
 * once the decision no longer matters: another device answered, the client
 * logged out or serving ended.
 */
export type AuthorizeSignerRequest = (
  request: SignerRequest,
  signal: AbortSignal,
) => Promise<SignerDecision>;

export interface SignerServeOptions {
  readonly connection: SignerConnection;
  readonly authorize: AuthorizeSignerRequest;
  /** Answers a new `nostrconnect://` link with its secret, once the relays listen. */
  readonly greeting?: {
    readonly secret: string;
    readonly onSent: (delivered: boolean) => void;
  };
}

/** A `bunker://` link the user hands to one client. */
export interface SignerPairing {
  readonly id: string;
  /** The first client that presents it is connected; never log it. */
  readonly secret: string;
  readonly relays: ReadonlyArray<RelayUrl>;
}

/** The client that presented a pairing's secret. */
export interface PairedSignerClient {
  readonly connection: SignerConnection;
  readonly metadata: SignerClientMetadata;
}

export interface SignerPairingOptions {
  readonly pairing: SignerPairing;
  readonly authorize: AuthorizeSignerRequest;
  /**
   * Called before the client is answered; store the connection here to serve
   * it again later. False or a rejection refuses the client and leaves the
   * link unused.
   */
  readonly onPaired: (client: PairedSignerClient) => boolean | Promise<boolean>;
}

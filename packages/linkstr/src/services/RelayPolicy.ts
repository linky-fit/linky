import { Context, Layer } from "effect";
import type { AppNamespace } from "../appMessages/domain";
import type { Pubkey, RelayUrl } from "../domain/primitives";

/**
 * One source of truth for where we read and where we write, so the two sets
 * cannot silently diverge per call site.
 */
export interface RelayPolicyService {
  /** Enables NIP-17 peer discovery and sets the inbox for self copies. */
  readonly dmRelays?: ReadonlyArray<RelayUrl> | undefined;
  /** A trusted service that also listens on the configured write relays. */
  readonly appMessageFallback?:
    | { readonly app: AppNamespace; readonly peer: Pubkey }
    | undefined;
  readonly readRelays: ReadonlyArray<RelayUrl>;
  readonly writeRelays: ReadonlyArray<RelayUrl>;
}

export class RelayPolicy extends Context.Service<
  RelayPolicy,
  RelayPolicyService
>()("linkstr/RelayPolicy") {
  static fixed(relays: RelayPolicyService): Layer.Layer<RelayPolicy> {
    return Layer.succeed(RelayPolicy, relays);
  }
}

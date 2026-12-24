import type { LinkauthAssertion, LinkauthTemplate } from "@linky-fit/linkauth";
import { wrapAssertion } from "@linky-fit/linkauth/signer";
import {
  signExternal,
  LinkstrIdentity,
  NostrTransport,
  SignedPlainEvent,
  type NostrSecretKey,
  type RelayUrl,
  type RelayPublishResult,
} from "@linky-fit/linkstr";
import { Data, Effect, Schema } from "effect";
import { finalizeEvent } from "nostr-tools/pure";
import { nowSeconds } from "../utils/time";

export const signSiteLogin = (
  template: LinkauthTemplate,
  secretKey: NostrSecretKey,
): LinkauthAssertion =>
  finalizeEvent({ ...template, created_at: nowSeconds() }, secretKey);

/** Signs the login template with the linkstr identity's main key. */
export const signSiteLoginAsIdentity = (template: LinkauthTemplate) =>
  Effect.flatMap(LinkstrIdentity, (identity) =>
    "secretKey" in identity
      ? Effect.succeed(signSiteLogin(template, identity.secretKey))
      : Effect.promise(() =>
          signExternal(identity, { ...template, created_at: nowSeconds() }),
        ),
  );

export interface SiteLoginDelivery {
  assertion: LinkauthAssertion;
  /** The site's receiving key from its domain document. */
  pubkey: string;
  /** The relays from the site's domain document, not the user's own. */
  relays: ReadonlyArray<string>;
  /** The build's relay URL check, as `makeNostrRelays` makes it. */
  isRelayUrl: (url: string) => url is RelayUrl;
}

export class SiteLoginNotDelivered extends Data.TaggedError(
  "SiteLoginNotDelivered",
)<{ results: ReadonlyArray<RelayPublishResult> }> {}

/** Wraps a signed login to the site's key and publishes it; fails unless at least one relay accepts. */
export const deliverSiteLogin = ({
  assertion,
  isRelayUrl,
  pubkey,
  relays,
}: SiteLoginDelivery) =>
  Effect.gen(function* () {
    const transport = yield* NostrTransport;
    const wrap = yield* Schema.decodeUnknownEffect(SignedPlainEvent)(
      wrapAssertion(assertion, pubkey),
    );
    const results = yield* transport.publish(relays.filter(isRelayUrl), wrap);
    if (!results.some((result) => result.accepted)) {
      return yield* new SiteLoginNotDelivered({ results });
    }
    return { wrapId: wrap.id, results };
  });

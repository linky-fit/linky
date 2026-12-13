import type { LinkauthAssertion, LinkauthTemplate } from "@linky-fit/linkauth";
import { wrapAssertion } from "@linky-fit/linkauth/signer";
import * as LSTR from "@linky-fit/linkstr";
import { Data, Effect, Schema } from "effect";
import { finalizeEvent } from "nostr-tools/pure";
import { nowSeconds } from "../utils/time";
export const signSiteLogin = (
  tpl: LinkauthTemplate,
  sk: LSTR.NostrSecretKey,
): LinkauthAssertion => finalizeEvent({ ...tpl, created_at: nowSeconds() }, sk);
export const signSiteLoginAsIdentity = (tpl: LinkauthTemplate) =>
  Effect.map(LSTR.LinkstrIdentity, ({ secretKey }) =>
    signSiteLogin(tpl, secretKey),
  );
export class SiteLoginNotDelivered extends Data.TaggedError(
  "SiteLoginNotDelivered",
)<{
  results: ReadonlyArray<LSTR.RelayPublishResult>;
}> {}
export const deliverSiteLogin = (p: {
  assertion: LinkauthAssertion;
  pubkey: string;
  relays: ReadonlyArray<string>;
  isRelayUrl: (url: string) => url is LSTR.RelayUrl;
}) =>
  Effect.gen(function* () {
    const tr = yield* LSTR.NostrTransport;
    const wrap = yield* Schema.decodeUnknownEffect(LSTR.SignedPlainEvent)(
      wrapAssertion(p.assertion, p.pubkey),
    );
    const results = yield* tr.publish(p.relays.filter(p.isRelayUrl), wrap);
    if (!results.some((r) => r.accepted))
      return yield* new SiteLoginNotDelivered({ results });
    return { wrapId: wrap.id, results };
  });

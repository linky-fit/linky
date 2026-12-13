function assert(ok: unknown, msg?: string): asserts ok {
  if (!ok) throw new Error(msg ?? "Assertion failed");
}
const eq = (a: unknown, b: unknown) => {
  if (a !== b) throw new Error(`Expected ${String(a)} === ${String(b)}`);
};
import { Effect, Result } from "effect";
import * as linkshu from "@linky-fit/linkshu";
import { getLightningAddressRequestUrl } from "@linky-fit/linkshu/lightning-address";
import * as linkstr from "@linky-fit/linkstr";
import * as auth from "@linky-fit/linkauth";
import * as client from "@linky-fit/linkauth/client";
import * as server from "@linky-fit/linkauth/server";
import * as signer from "@linky-fit/linkauth/signer";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";

const AUD = "https://shop.example";
const RELAYS = ["wss://relay.example"] as const;

async function checkLinkauth() {
  const [nonce, rxKey, key] = [
    auth.createNonce(),
    generateSecretKey(),
    generateSecretKey(),
  ];
  const cb = `${AUD}/login/done`;
  const doc = server.domainDocument({
    audience: AUD,
    name: "Shop",
    pubkey: server.publicKeyOf(rxKey),
    relays: RELAYS,
    callbacks: [cb],
  });
  const fetch = () => Promise.resolve(new Response(JSON.stringify(doc)));
  const links = client.linkauthLinks({ audience: AUD, nonce, callbackUrl: cb });
  const now = Math.floor(Date.now() / 1000);

  const same = await signer.resolveLinkauthLink(links.openUrl, { fetch });
  assert(same.ok && same.login.delivery.kind === "callback");
  const signed = finalizeEvent(
    { ...same.login.template, created_at: now },
    key,
  );
  const ret = client.readCallback(
    signer.buildCallbackUrl(same.login.delivery.url, signed),
  );
  assert(ret !== null && "assertion" in ret);
  const ver = server.verifyLinkauth(ret.assertion, { audience: AUD, nonce });
  assert(ver.ok && ver.pubkey === signed.pubkey);

  const cross = await signer.resolveLinkauthLink(links.qrUrl, { fetch });
  assert(cross.ok && cross.login.delivery.kind === "nostr");
  const wrap = signer.wrapAssertion(signed, cross.login.delivery.pubkey);
  const rx = await server.receiveLinkauth({
    secretKey: rxKey,
    relays: cross.login.delivery.relays,
    audience: AUD,
    nonce,
    pool: { querySync: () => Promise.resolve([wrap]) },
  });
  assert(rx.ok && rx.pubkey === signed.pubkey);

  const nip98 = finalizeEvent(
    {
      kind: 27235,
      tags: [["u", "https://npub.linky.fit/api"]],
      content: "",
      created_at: now,
    },
    key,
  );
  const ref = server.verifyLinkauth(nip98, { audience: AUD, nonce });
  assert(!ref.ok && ref.reason === "wrong-kind");

  const pool: client.LinkauthRelayPool = {
    subscribeMany: () => ({ close: () => undefined }),
    publish: () => [],
  };
  const nip46 = client.connectNip46({
    audience: AUD,
    nonce,
    name: "Shop",
    relays: RELAYS,
    pool,
  });
  const link = linkstr.parseNostrConnectUri(nip46.uri);
  assert(link !== null && linkstr.linkauthAudience(link) === AUD);
  eq(auth.normalizeAudience(`${AUD}/path`), AUD);
  assert(
    signer.isCanonicalAuthTemplate(
      auth.authTemplate({ audience: AUD, nonce }),
      AUD,
    ),
  );
  nip46.cancel();
  const err = await nip46.assertion.then(
    () => null,
    (e: unknown) => e,
  );
  assert(err instanceof Error && err.name === "LinkauthError");
}

export async function checkConsumer() {
  const bip39Seed = linkshu.Bip39Seed.make(
    crypto.getRandomValues(new Uint8Array(64)),
  );
  await linkshu.runLinkshu(
    { bip39Seed },
    Effect.gen(function* () {
      eq((yield* (yield* linkshu.Tokens).balances).total, 0);
      const noMint: ReturnType<typeof linkshu.planSendMint> = null;
      eq(linkshu.planSendMint({ balances: [], amount: 1 }), noMint);
      const r = yield* Effect.result(
        (yield* linkshu.Receive).receive(
          new linkshu.ReceiveDraft({ text: "bad" }),
        ),
      );
      assert(Result.isFailure(r) && r.failure._tag === "TokenParseFailed");
    }),
  );
  eq(
    getLightningAddressRequestUrl("Dave@example.com"),
    "https://example.com/.well-known/lnurlp/dave",
  );
  const pk = linkstr.derivePubkey(
    linkstr.NostrSecretKey.make(crypto.getRandomValues(new Uint8Array(32))),
  );
  eq(linkstr.decodeNpub(linkstr.encodeNpub(pk)), pk);
  await checkLinkauth();
  console.log("Packed packages passed");
}

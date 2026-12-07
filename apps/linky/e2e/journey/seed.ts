// Builds the JSON payload for `bun run journey seed <device>`: the history to seed, real proofs of the main mint,
// and contacts whose profiles it publishes to the stack's relay, so the app has profiles to fetch.
import { MintUrl } from "@linky-fit/linkshu";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import { Relay } from "nostr-tools/relay";
import {
  parseSeedArgs,
  SEED_USAGE,
} from "@linky-fit/linky-core/e2e/seedAccountHistory";
import { fetchActiveSatKeysetId, mintProofs } from "../helpers/heavyAccount";

const parsed = parseSeedArgs(process.argv.slice(2));
if (parsed.help) {
  console.error(SEED_USAGE);
  process.exit(0);
}
if (!process.env.LINKSHU_MINT_URL) {
  throw new Error(
    "LINKSHU_MINT_URL is not set; run this through bun run journey",
  );
}
const mintUrl = MintUrl.make(process.env.LINKSHU_MINT_URL);
const relayUrl = process.env.LINKY_JOURNEY_NOSTR_RELAY_URL;
if (!relayUrl) throw new Error("LINKY_JOURNEY_NOSTR_RELAY_URL is not set");
const relay = await Relay.connect(relayUrl);
const contactPubkeys = await Promise.all(
  Array.from({ length: parsed.counts.contacts }, async (_, i) => {
    const secretKey = generateSecretKey();
    await relay.publish(
      finalizeEvent(
        {
          kind: 0,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content: JSON.stringify({
            name: `Heavy contact ${i + 1}`,
            about: "A contact seeded by bun run journey seed",
          }),
        },
        secretKey,
      ),
    );
    return getPublicKey(secretKey);
  }),
);
relay.close();
const payload = {
  history: {
    mint: mintUrl,
    keysetId: await fetchActiveSatKeysetId(mintUrl),
    ...parsed.counts,
    contactPubkeys,
  },
  proofs: await mintProofs(
    mintUrl,
    Array.from({ length: parsed.proofs }, (_, i) => 2 ** (i % 10)),
  ),
  hookedOrigin: `http://localhost:${process.env.LINKY_JOURNEY_HOOKED_PORT}`,
};
console.log(JSON.stringify(payload));

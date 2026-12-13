import { MintUrl } from "@linky-fit/linkshu";
import * as nt from "nostr-tools";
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
const [rawMint, relayUrl] = [
  process.env.LINKSHU_MINT_URL,
  process.env.LINKY_JOURNEY_NOSTR_RELAY_URL,
];
if (!rawMint || !relayUrl) throw new Error("Run this through bun run journey");
const mintUrl = MintUrl.make(rawMint);
const relay = await Relay.connect(relayUrl);
const contactPubkeys = await Promise.all(
  Array.from({ length: parsed.counts.contacts }, async (_, i) => {
    const sk = nt.generateSecretKey();
    const content = JSON.stringify({
      name: `Heavy contact ${i + 1}`,
      about: "A contact seeded by bun run journey seed",
    });
    await relay.publish(
      nt.finalizeEvent(
        {
          kind: 0,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content,
        },
        sk,
      ),
    );
    return nt.getPublicKey(sk);
  }),
);
relay.close();
const proofAmts = Array.from(
  { length: parsed.proofs },
  (_, i) => 2 ** (i % 10),
);
console.log(
  JSON.stringify({
    history: {
      mint: mintUrl,
      keysetId: await fetchActiveSatKeysetId(mintUrl),
      ...parsed.counts,
      contactPubkeys,
    },
    proofs: await mintProofs(mintUrl, proofAmts),
    hookedOrigin: `http://localhost:${process.env.LINKY_JOURNEY_HOOKED_PORT}`,
  }),
);

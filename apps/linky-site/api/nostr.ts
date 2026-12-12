import { Option, Schema } from "effect";
import { SimplePool } from "nostr-tools/pool";
import recommendedRelays from "../public/recommended-relays.json" with { type: "json" };
import * as N from "./_npubcash.js";
import { safeFetch } from "./_safeFetch.js";

const NostrJson = Schema.fromJsonString(
  Schema.Struct({ names: Schema.Record(Schema.String, Schema.String) }),
);

const fetchWriteRelays = async (pubkey: string): Promise<string[]> => {
  const pool = new SimplePool();
  try {
    const ev = await pool.get(
      recommendedRelays.nostr,
      { kinds: [10002], authors: [pubkey] },
      { maxWait: 2500 },
    );
    return (ev?.tags ?? []).flatMap(([tag, r, m]) =>
      tag === "r" && r && m !== "read" && URL.parse(r)?.protocol === "wss:"
        ? [r]
        : [],
    );
  } finally {
    pool.destroy();
  }
};

export default async function handler(req: N.ApiRequest, res: N.ApiResponse) {
  try {
    const url = new URL("/.well-known/nostr.json", N.getNpubcashBaseUrl());
    const name = N.getFirstQueryValue(req.query?.name);
    if (name) url.searchParams.set("name", name);
    const result = await safeFetch(url);
    const pubkey =
      name && result.status === 200
        ? Option.getOrUndefined(
            Schema.decodeUnknownOption(NostrJson)(result.text),
          )?.names[name]
        : undefined;
    if (!name || !pubkey) return N.sendPublicProxyResult(res, result);
    const relays = await fetchWriteRelays(pubkey).catch(() => []);
    N.setJsonProxyHeaders(res);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Cache-Control",
      relays.length
        ? "public, s-maxage=300, stale-while-revalidate=3600"
        : "public, s-maxage=60",
    );
    res.status(200).json({
      names: { [name]: pubkey },
      relays: relays.length ? { [pubkey]: relays } : {},
    });
  } catch {
    N.sendProxyFailure(res);
  }
}

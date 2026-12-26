import { Option, Schema } from "effect";
import { fetchNewestEvents } from "./_newestEvents.js";
import {
  getFirstQueryValue,
  getNpubcashBaseUrl,
  sendProxyFailure,
  sendPublicProxyResult,
  setJsonProxyHeaders,
  type ApiRequest,
  type ApiResponse,
} from "./_npubcash.js";
import { safeFetch, type SafeFetchResult } from "./_safeFetch.js";

const NostrJson = Schema.fromJsonString(
  Schema.Struct({
    names: Schema.Record(Schema.String, Schema.String),
  }),
);

const isWssUrl = (value: string): boolean =>
  URL.canParse(value) && new URL(value).protocol === "wss:";

/**
 * The write relays of the user's NIP-65 relay list, as found on Linky's default
 * relays. They are only hints beside the pubkey, so the last relay is never needed.
 */
const fetchWriteRelays = async (pubkey: string) => {
  const {
    events: [relayList],
    complete,
  } = await fetchNewestEvents(
    [{ kinds: [10002], authors: [pubkey] }],
    () => true,
  );
  const relays = (relayList?.tags ?? []).flatMap(([tag, relay, marker]) =>
    tag === "r" && relay && marker !== "read" && isWssUrl(relay) ? [relay] : [],
  );
  return { relays, complete };
};

const resolvedPubkey = (
  result: SafeFetchResult,
  name: string,
): string | undefined =>
  result.status === 200
    ? Option.getOrUndefined(Schema.decodeUnknownOption(NostrJson)(result.text))
        ?.names[name]
    : undefined;

const sendNameWithRelays = async (
  res: ApiResponse,
  name: string,
  pubkey: string,
) => {
  const { relays, complete } = await fetchWriteRelays(pubkey).catch(() => ({
    relays: [],
    complete: false,
  }));
  setJsonProxyHeaders(res);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Cache-Control",
    complete && relays.length > 0
      ? "public, s-maxage=300, stale-while-revalidate=3600"
      : "public, max-age=0, s-maxage=60, must-revalidate",
  );
  res.status(200).json({
    names: { [name]: pubkey },
    relays: relays.length > 0 ? { [pubkey]: relays } : {},
  });
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  try {
    const targetUrl = new URL("/.well-known/nostr.json", getNpubcashBaseUrl());
    const name = getFirstQueryValue(req.query?.name);
    if (name) {
      targetUrl.searchParams.set("name", name);
    }

    const result = await safeFetch(targetUrl);
    const pubkey = name ? resolvedPubkey(result, name) : undefined;
    if (name && pubkey) {
      await sendNameWithRelays(res, name, pubkey);
    } else {
      sendPublicProxyResult(res, result);
    }
  } catch {
    sendProxyFailure(res);
  }
}

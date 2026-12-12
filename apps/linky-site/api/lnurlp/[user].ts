import { Option, Schema } from "effect";
import * as N from "../_npubcash.js";
import { safeFetch } from "../_safeFetch.js";

const LnurlMetadata = Schema.fromJsonString(
  Schema.Array(Schema.Array(Schema.Unknown)),
);

const rewritePayRequest = (
  text: string,
  origin: string,
  user: string,
): string => {
  const payload = N.parseJsonObject(text);
  if (!payload) return text;
  const entries = Option.getOrNull(
    Schema.decodeUnknownOption(LnurlMetadata)(payload.metadata),
  );
  const host = URL.parse(origin)?.host;
  const metadata =
    host && entries?.some(([t]) => t === "text/identifier")
      ? JSON.stringify(
          entries.map((e) =>
            e[0] === "text/identifier"
              ? ["text/identifier", `${user.toLowerCase()}@${host}`]
              : e,
          ),
        )
      : payload.metadata;
  return JSON.stringify({
    ...payload,
    callback: `${origin}/.well-known/lnurlp/${encodeURIComponent(user)}`,
    metadata,
  });
};

export default async function handler(req: N.ApiRequest, res: N.ApiResponse) {
  try {
    const user = N.getFirstQueryValue(req.query?.user);
    if (!user) return res.status(400).json({ error: "Missing user" });
    const url = new URL(
      `/.well-known/lnurlp/${encodeURIComponent(user)}`,
      N.getNpubcashBaseUrl(),
    );
    const [amount, nostr] = [
      N.getFirstQueryValue(req.query?.amount),
      N.getFirstQueryValue(req.query?.nostr),
    ];
    if (amount) url.searchParams.set("amount", amount);
    if (nostr) url.searchParams.set("nostr", nostr);
    const result = await safeFetch(url);
    N.sendPublicProxyResult(res, {
      ...result,
      text: amount
        ? result.text
        : rewritePayRequest(result.text, N.getPublicOrigin(req), user),
    });
  } catch {
    N.sendProxyFailure(res);
  }
}

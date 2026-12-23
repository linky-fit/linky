import { decodePaymentRequestPayload } from "@linky-fit/linkshu/payment-request";
import { Atom } from "effect/reactivity";
import type { TokenSource } from "../../lib/cashuReceiveEvent";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { extractCashuTokenFromText } from "../../lib/tokenText";
import type { LocalNostrMessage } from "../../types/appTypes";
import { localMessagesAtom } from "./readModel";

// The original comes last: an edit carrying the same token does not change what it paid.
const tokenTextsOf = ({
  content,
  originalContent,
}: LocalNostrMessage): ReadonlyMap<string, string> =>
  new Map(
    [content, originalContent ?? ""].flatMap((text) => {
      const token = extractCashuTokenFromText(text);
      return token === null ? [] : [[createCashuTokenId(token), text]];
    }),
  );

/** By `createCashuTokenId` of the token's text. What messages with the same token disagree on is unknown. */
export const tokenSourcesOf = (
  messages: readonly LocalNostrMessage[],
): ReadonlyMap<string, TokenSource> => {
  const sources = new Map<string, TokenSource>();
  for (const message of messages) {
    if (message.direction !== "in") continue;
    for (const [key, text] of tokenTextsOf(message)) {
      const previous = sources.get(key);
      const payload = decodePaymentRequestPayload(text);
      const source = {
        contactId: message.contactId || null,
        note: payload?.memo ?? null,
        requestId: payload?.requestId ?? null,
      };
      const agreed = (field: keyof TokenSource): string | null =>
        previous === undefined || previous[field] === source[field]
          ? source[field]
          : null;
      sources.set(key, {
        contactId: agreed("contactId"),
        note: agreed("note"),
        requestId: agreed("requestId"),
      });
    }
  }
  return sources;
};

export const tokenSourcesAtom = Atom.readable((get) =>
  tokenSourcesOf(get(localMessagesAtom)),
);

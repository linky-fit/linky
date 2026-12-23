import { Atom } from "effect/reactivity";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { extractCashuTokenFromText } from "../../lib/tokenText";
import { localMessagesAtom } from "./readModel";

/** The contact whose message brought each token, by token id; null when several did. */
export const senderByTokenAtom = Atom.readable(
  (get): ReadonlyMap<string, string | null> => {
    const senders = new Map<string, string | null>();
    for (const message of get(localMessagesAtom)) {
      if (message.direction !== "in" || !message.contactId) continue;
      const token = extractCashuTokenFromText(message.content);
      if (!token) continue;
      const key = createCashuTokenId(token);
      const previous = senders.get(key);
      senders.set(
        key,
        previous === undefined || previous === message.contactId
          ? message.contactId
          : null,
      );
    }
    return senders;
  },
);

import { RegistryContext } from "@linky-fit/linkstr-react";
import React from "react";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { extractCashuTokenFromText } from "../../lib/tokenText";
import type { TokenSource } from "../../lib/cashuReceiveEvent";
import { tokenSourcesAtom } from "../../state/wallet/untrustedReceipts";

export type FindTokenSource = (tokenText: string) => TokenSource | null;

/** Looks up the message a token came in, read only when a receive asks. */
export const useTokenSource = (): FindTokenSource => {
  const registry = React.useContext(RegistryContext);
  return React.useCallback(
    (tokenText) => {
      const token = extractCashuTokenFromText(tokenText);
      return token === null
        ? null
        : (registry.get(tokenSourcesAtom).get(createCashuTokenId(token)) ??
            null);
    },
    [registry],
  );
};

import type { CashuOperationId } from "@linky-fit/linksync";
import { Atom, type AtomRegistry } from "effect/reactivity";

export const tokenSendsInFlightAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<CashuOperationId>>([]),
);

export const sendIssuedTokenOnce = async (
  registry: AtomRegistry.AtomRegistry,
  tokenId: CashuOperationId,
  send: () => Promise<void>,
): Promise<void> => {
  if (registry.get(tokenSendsInFlightAtom).includes(tokenId)) return;
  registry.update(tokenSendsInFlightAtom, (ids) => [...ids, tokenId]);
  try {
    await send();
  } finally {
    registry.update(tokenSendsInFlightAtom, (ids) =>
      ids.filter((id) => id !== tokenId),
    );
  }
};

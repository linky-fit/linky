import type { CashuOperationId } from "@linky-fit/linksync";
import { Atom, type AtomRegistry } from "effect/reactivity";

/** Issued tokens on their way to a contact, from the contact's pick until the send settles. */
export const tokenSendsInFlightAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<CashuOperationId>>([]),
);

/** Runs `send` for the issued token `tokenId` unless a send of it is already in flight. */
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

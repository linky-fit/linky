import {
  encodeNpub,
  identityFromNsec,
  type ExternalSigner,
} from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import type { SessionSecrets, SessionState } from "../../platform/session";

export type { SessionSecrets, SessionState };

/** Seeded at boot from `loadSession`; an identity switch, restore or logout reloads the page. */
export const sessionAtom = Atom.keepAlive(
  Atom.make<SessionState>({ _tag: "SignedOut" }),
);

export const sessionSecrets = (session: SessionState): SessionSecrets | null =>
  session._tag === "SignedIn" ? session.secrets : null;

/** Set only at boot. The wallet and Evolu keep their own recovery seed. */
export const externalSignerAtom = Atom.keepAlive(
  Atom.make<(ExternalSigner & { readonly connectedAtSec: number }) | null>(
    null,
  ),
);

export const currentNsecAtom = Atom.make((get) =>
  get(externalSignerAtom)
    ? null
    : (sessionSecrets(get(sessionAtom))?.nsec ?? null),
);

/** The session identity's public key, hex. */
export const currentPubkeyAtom = Atom.make((get) => {
  const signer = get(externalSignerAtom);
  if (signer) return signer.pubkey;
  const nsec = get(currentNsecAtom);
  return nsec ? (identityFromNsec(nsec)?.pubkey ?? null) : null;
});

export const currentNpubAtom = Atom.make((get) => {
  const pubkey = get(currentPubkeyAtom);
  return pubkey === null ? null : encodeNpub(pubkey);
});

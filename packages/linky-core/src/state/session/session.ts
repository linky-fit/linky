import { encodeNpub, identityFromNsec } from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import type { SessionSecrets, SessionState } from "../../platform/session";
import { keep } from "../platform";
export type { SessionSecrets, SessionState };
export const sessionAtom = keep<SessionState>({ _tag: "SignedOut" });
export const sessionSecrets = (session: SessionState): SessionSecrets | null =>
  session._tag === "SignedIn" ? session.secrets : null;
export const currentNsecAtom = Atom.make(
  (get) => sessionSecrets(get(sessionAtom))?.nsec ?? null,
);
export const currentPubkeyAtom = Atom.make((get) => {
  const nsec = get(currentNsecAtom);
  return nsec ? (identityFromNsec(nsec)?.pubkey ?? null) : null;
});
export const currentNpubAtom = Atom.make((get) => {
  const pubkey = get(currentPubkeyAtom);
  return pubkey === null ? null : encodeNpub(pubkey);
});

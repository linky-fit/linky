import { decodeNpub, encodeNprofile } from "@linky-fit/linkstr";
import { linkstrConfigAtom, useAtomValue } from "@linky-fit/linkstr-react";

export const useOwnNprofile = (currentNpub: string | null) => {
  const readRelays = useAtomValue(linkstrConfigAtom)?.readRelays;
  const pubkey = decodeNpub(currentNpub ?? "");
  return pubkey && readRelays ? encodeNprofile(pubkey, readRelays) : null;
};

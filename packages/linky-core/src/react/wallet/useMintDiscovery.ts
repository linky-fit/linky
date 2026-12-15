import {
  AsyncResult,
  useAtomRefresh,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import {
  peerListingsAtom,
  peerListingsReachReader,
} from "../../state/contacts/listings";
import { currentPubkeyAtom } from "../../state/session/session";
import { allowTestMintsAtom } from "../../state/session/settings";
import {
  localMintDiscoveryAtom,
  mintRatingsAtom,
  rankMints,
} from "../../state/wallet/mintRatings";
import { useSharingContacts } from "../collaboration/useCollaboration";

export function useMintDiscovery() {
  const peers = useAtomValue(peerListingsAtom);
  const own = useAtomValue(currentPubkeyAtom);
  const contacts = useSharingContacts();
  const allowTest = useAtomValue(allowTestMintsAtom);
  const local = useAtomValue(localMintDiscoveryAtom);
  const ratings = useAtomValue(mintRatingsAtom);
  const retry = useAtomRefresh(mintRatingsAtom);
  const ranked = useMemo(
    () =>
      rankMints(
        AsyncResult.isSuccess(ratings) ? ratings.value : [],
        contacts.flatMap(({ pubkey, name, pictureUrl }) => {
          const peer = peers[pubkey];
          if (
            pubkey === own ||
            !peer?.document.trustedMints ||
            !peerListingsReachReader(peer)
          )
            return [];
          return [
            { pubkey, name, pictureUrl, mints: peer.document.trustedMints },
          ];
        }),
        allowTest,
        local,
      ),
    [peers, own, contacts, ratings, allowTest, local],
  );
  return {
    ranked,
    retry,
    loading: AsyncResult.isInitial(ratings),
    offline: AsyncResult.isFailure(ratings),
  };
}

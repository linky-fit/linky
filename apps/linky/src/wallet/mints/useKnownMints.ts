import { waitingQuoteMintsAtom } from "@linky-fit/linky-core/state/wallet/npubCash";
import { trustedMintsAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  holdingOf,
  mintHoldings,
} from "@linky-fit/linky-core/lib/mintHoldings";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useDefaultMintUrl } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useIsMintDeleted } from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";

import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet/mintInfo";
import {
  isHiddenTestMint,
  normalizeMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";
import { presetMints } from "../../platform/config";

/**
 * The mints the screens list and open, as the Vite mints page lists them:
 * the remaining presets, accepted mints, the default and mints with funds or tokens
 * waiting for it, test mints only while allowed; null until the inventory
 * and the mint info are read.
 */
export const useListedMints = () => {
  const blocked = useAtomValue(waitingQuoteMintsAtom);
  const trusted = useAtomValue(trustedMintsAtom);
  const { allowTestMints } = useAllowTestMints();

  const defaultMintUrl = useDefaultMintUrl();
  const isDeleted = useIsMintDeleted();
  const { deferredReceives, loaded, proofs } = useWalletInventory();
  const holdings = useMemo(
    () => mintHoldings(proofs, deferredReceives),
    [deferredReceives, proofs],
  );
  const selectedMint = defaultMintUrl;
  const presets = useMemo(
    () => presetMints.map(normalizeMintUrl).filter((mint) => !isDeleted(mint)),
    [isDeleted],
  );
  const mints = useMemo(() => {
    const set = new Set([...presets, ...blocked]);
    if (selectedMint) set.add(selectedMint);
    for (const mint of trusted) set.add(mint);
    for (const [mint, holding] of holdings)
      if (holding.balance > 0 || holding.pending > 0) set.add(mint);
    return [...set].filter((mint) => !isHiddenTestMint(mint, allowTestMints));
  }, [blocked, trusted, allowTestMints, holdings, presets, selectedMint]);
  return {
    holdings,
    blocked,
    trusted,
    presets,
    mints: loaded ? mints : null,
    selectedMint,
  };
};

/**
 * Every mint a mint screen may show: the listed ones and those whose info
 * the device keeps, such as a mint just added; null while loading.
 */
export const useOpenableMints = (): ReadonlyArray<string> | null => {
  const { allowTestMints } = useAllowTestMints();
  const { mints } = useListedMints();
  const ownerKnown = Option.isSome(
    AsyncResult.value(useAtomValue(appOwnerIdAtom)),
  );
  const infos = useAtomValue(mintInfoDedupedAtom);
  return useMemo(() => {
    if (mints === null || !ownerKnown) return null;
    const set = new Set(mints);
    for (const { canonicalUrl } of infos) {
      const mint = normalizeMintUrl(canonicalUrl);
      if (mint && !isHiddenTestMint(mint, allowTestMints)) set.add(mint);
    }
    return [...set];
  }, [allowTestMints, infos, mints, ownerKnown]);
};

export { holdingOf };

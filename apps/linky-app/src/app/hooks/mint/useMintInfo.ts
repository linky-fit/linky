import {
  useMintInfoWatchers as useCoreMintInfoWatchers,
  type MintInfoWatchersParams,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useDeferredOnlineReady } from "@linky-fit/linky/platform/useDeferredOnlineReady.web";
import { MAIN_MINT_URL, PRESET_MINTS } from "../../../utils/mint";

export {
  useDeleteMint,
  useIsMintDeleted,
  useMintIcons,
  useMintInfo,
  useMintInfoByUrl,
  useMintRuntime,
  useRefreshMintInfo,
  useTouchMintInfo,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";

/** `useMintInfoWatchers` on the build's mints, once startup network work may begin. */
export const useMintInfoWatchers = (
  params: Omit<
    MintInfoWatchersParams,
    "canRunNetworkWork" | "mainMintUrl" | "presetMints"
  >,
): void =>
  useCoreMintInfoWatchers({
    ...params,
    canRunNetworkWork: useDeferredOnlineReady(),
    mainMintUrl: MAIN_MINT_URL,
    presetMints: PRESET_MINTS,
  });

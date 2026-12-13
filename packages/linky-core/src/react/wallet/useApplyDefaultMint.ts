import { useAtomSuspense } from "@linky-fit/linkstr-react";
import { currentNpubAtom, currentNsecAtom } from "../../state/session/session";
import { defaultMintCommandsAtom } from "../../state/wallet/defaultMint";
import * as N from "../../state/wallet/npubCash";
import { normalizeMintUrl } from "../../utils/mint";
import { useRegistry } from "../helpers";
import { usePushToast, useSetStatus, useTranslation } from "../shell";

export const useApplyDefaultMint = (serverUrl: string) => {
  const reg = useRegistry();
  const { setDefaultMint } = useAtomSuspense(defaultMintCommandsAtom).value;
  const toast = usePushToast();
  const set = useSetStatus();
  const { t } = useTranslation();
  return async (mintUrl: string) => {
    const mint = normalizeMintUrl(mintUrl);
    if (!URL.canParse(mint)) {
      toast(t("mintUrlInvalid"));
      return false;
    }
    try {
      set(t("mintUpdating"));
      const currentNpub = reg.get(currentNpubAtom);
      const currentNsec = reg.get(currentNsecAtom);
      await N.updateNpubCashMint({ currentNpub, currentNsec, mint, serverUrl });
    } catch (e) {
      const miss = String(e ?? "").includes("Missing nsec");
      toast(t(miss ? "profileMissingNpub" : "mintUpdateFailed"));
      set(null);
      return false;
    }
    reg.set(N.npubCashSyncedMintAtom, mint);
    await setDefaultMint(mint);
    set(t("mintSaved"));
    return true;
  };
};

import {
  RegistryContext,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import { normalizeMintUrl } from "../../utils/mint";
import { isMintDeleted, mintInfoRowsAtom } from "../../state/wallet/mintInfo";
import { defaultMintCommandsAtom } from "../../state/wallet/defaultMint";
import {
  npubCashSyncedMintAtom,
  updateNpubCashMint,
} from "../../state/wallet/npubCash";
import {
  currentNpubAtom,
  currentNsecAtom,
  externalSignerAtom,
} from "../../state/session/session";
import { usePushToast, useSetStatus, useTranslation } from "../shell";

const isUrl = (value: string): boolean => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
};

/** Makes `mintUrl` the default mint, updating npub.cash first for local keys; moves no funds. */
export const useApplyDefaultMint = (serverUrl: string) => {
  const registry = React.useContext(RegistryContext);
  const currentNpub = useAtomValue(currentNpubAtom);
  const signer = useAtomValue(externalSignerAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const { setDefaultMint } = useAtomSuspense(defaultMintCommandsAtom).value;
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  return React.useCallback(
    async (mintUrl: string): Promise<boolean> => {
      const cleaned = normalizeMintUrl(mintUrl);
      if (!isUrl(cleaned)) {
        pushToast(t("mintUrlInvalid"));
        return false;
      }
      try {
        setStatus(t("mintUpdating"));
        if (!signer)
          await updateNpubCashMint({
            currentNpub,
            currentNsec,
            mint: cleaned,
            serverUrl,
          });
      } catch (error) {
        pushToast(
          String(error ?? "").includes("Missing nsec")
            ? t("profileMissingNpub")
            : t("mintUpdateFailed"),
        );
        setStatus(null);
        return false;
      }
      if (!signer) registry.set(npubCashSyncedMintAtom, cleaned);
      if (isMintDeleted(registry.get(mintInfoRowsAtom), cleaned)) {
        registry.update(mintInfoRowsAtom, (rows) =>
          rows.filter((row) => normalizeMintUrl(row.url) !== cleaned),
        );
      }
      const saved = await setDefaultMint(cleaned);
      if (!saved.ok) {
        setStatus(t("mintUpdateFailed"));
        return false;
      }
      setStatus(t("mintSaved"));
      return true;
    },
    [
      currentNpub,
      currentNsec,
      pushToast,
      registry,
      serverUrl,
      signer,
      setDefaultMint,
      setStatus,
      t,
    ],
  );
};

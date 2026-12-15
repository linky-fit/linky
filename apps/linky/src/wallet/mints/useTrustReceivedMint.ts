import { useDefaultMint } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useLoadedSetting } from "@linky-fit/linky-core/react/useLinksync";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { mintTrustLoadedAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";

export function useTrustReceivedMint() {
  const { t } = useTranslation();
  const { setDefaultMint } = useDefaultMint();
  const savedDefault = useLoadedSetting("defaultMint");
  const setStatus = useSetStatus();

  const { trusted, setTrusted } = useMintTrust();
  const { walletOpRunning } = useWalletOps();
  const trustRead = useAtomValue(mintTrustLoadedAtom);
  const makeDefault =
    trustRead && trusted.length === 0 && savedDefault === null
      ? async (mint: string) => {
          const saved = await setDefaultMint(mint, { onlyIfUnset: true });
          if (!saved.ok) setStatus(t("mintUpdateFailed"));
          return saved.ok;
        }
      : undefined;
  const ready = trustRead && savedDefault !== undefined && !walletOpRunning;
  const trust = async (mint: string) => {
    if (!ready) return false;
    if (trusted.includes(mint)) return true;
    if (!(await setTrusted(mint, true))) return false;
    return makeDefault ? makeDefault(mint) : true;
  };
  return { trusted, trust, ready, makeDefault, walletOpRunning };
}

import { useAtomValue } from "@linky-fit/linkstr-react";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  isHiddenTestMint,
  isTestMintUrl,
  normalizeMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { Button, Stack, TextField } from "@linky-fit/ui";
import { useState } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";
import { useSingleFlight } from "../useSingleFlight";

const ROUTE = { kind: "mintNew" } as const;

const parseMintUrlInput = (value: string): string | null => {
  const trimmed = value.trim();
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const cleaned = normalizeMintUrl(withScheme);
  try {
    const { hostname } = new URL(cleaned);
    return hostname.includes(".") || isTestMintUrl(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
};

/** Adds a mint by its URL and makes it the default mint, at npub.cash first; moves no funds. */
export function MintNewScreen() {
  const { t } = useTranslation();
  const { config } = useAtomValue(platformAtom);
  const { allowTestMints } = useAllowTestMints();
  const applyDefaultMint = useApplyDefaultMint(config.npubCash.serverUrl);
  const { walletOpRunning } = useWalletOps();
  const setStatus = useSetStatus();
  const { replace } = useNavigate();
  const [mintUrl, setMintUrl] = useState("");
  const add = useSingleFlight(async () => {
    const cleaned = parseMintUrlInput(mintUrl);
    if (!cleaned) {
      setStatus(t("mintUrlInvalid"));
      return;
    }
    if (isHiddenTestMint(cleaned, allowTestMints)) {
      setStatus(t("mintTestMintNotAllowed"));
      return;
    }
    if (await applyDefaultMint(cleaned)) replace({ kind: "mint", id: cleaned });
  });
  return (
    <AppScreen route={ROUTE}>
      <Stack gap="$lg">
        <TextField
          testID="mint-url"
          label={t("mintAddUrl")}
          value={mintUrl}
          onChangeText={setMintUrl}
          placeholder="https://…"
          disabled={add.busy}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <Button
          testID="mint-add-submit"
          loading={add.busy}
          onPress={() => void add.run()}
          disabled={!mintUrl.trim() || walletOpRunning || add.busy}
        >
          {t("mintAddButton")}
        </Button>
      </Stack>
    </AppScreen>
  );
}

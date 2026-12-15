import { MintRatings } from "./MintRatings";
import { issuerUrl } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";

import {
  isHiddenTestMint,
  isTestMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { Button, Stack, Text, TextField } from "@linky-fit/ui";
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
  const cleaned = issuerUrl(withScheme);
  if (!cleaned) return null;
  try {
    const { hostname } = new URL(cleaned);
    return hostname.includes(".") || isTestMintUrl(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
};

/** Trusting a mint leaves the default unchanged. */
export function MintNewScreen() {
  const { t } = useTranslation();

  const { allowTestMints } = useAllowTestMints();
  const { setTrusted } = useMintTrust();
  const { walletOpRunning } = useWalletOps();
  const setStatus = useSetStatus();
  const { replace } = useNavigate();
  const [mintUrl, setMintUrl] = useState("");
  const cleaned = parseMintUrlInput(mintUrl);
  const add = useSingleFlight(async () => {
    if (!cleaned) return;
    if (isHiddenTestMint(cleaned, allowTestMints)) {
      setStatus(t("mintTestMintNotAllowed"));
      return;
    }
    if (await setTrusted(cleaned, true)) replace({ kind: "mint", id: cleaned });
  });
  return (
    <AppScreen route={ROUTE}>
      <Stack gap="$lg">
        <TextField
          testID="mint-url"
          label={t("mintAddUrl")}
          value={mintUrl}
          onChangeText={setMintUrl}
          placeholder={t("mintSearch")}
          disabled={add.busy}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <MintRatings query={mintUrl} preview={cleaned} onChoose={setMintUrl} />
        {cleaned ? (
          <>
            <Stack gap="$sm">
              <Text variant="label">{cleaned}</Text>
              <MintRatings mint={cleaned} />
            </Stack>
            <Text color="$colorMuted">{t("mintTrustInfo")}</Text>
            <Button
              testID="mint-add-submit"
              loading={add.busy}
              onPress={() => void add.run()}
              disabled={walletOpRunning || add.busy}
            >
              {t("mintTrust")}
            </Button>
          </>
        ) : null}
      </Stack>
    </AppScreen>
  );
}

import { MintIdentity } from "./MintParts";
import { MintDiscovery, MintRatings } from "./MintRatings";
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
  const { replace } = useNavigate();
  return (
    <AppScreen route={ROUTE}>
      <MintPicker onTrusted={(id) => replace({ kind: "mint", id })} />
    </AppScreen>
  );
}

export function MintPicker({
  exclude,
  initial = "",
  makeDefault,
  onTrusted,
}: {
  readonly exclude?: string;
  readonly initial?: string;
  readonly makeDefault?: ((mint: string) => Promise<void>) | undefined;
  readonly onTrusted: (mint: string) => void;
}) {
  const { t } = useTranslation();
  const { allowTestMints } = useAllowTestMints();
  const { setTrusted } = useMintTrust();
  const { walletOpRunning } = useWalletOps();
  const setStatus = useSetStatus();
  const [mintUrl, setMintUrl] = useState(initial);
  const parsed = parseMintUrlInput(mintUrl);
  const cleaned = parsed === exclude ? null : parsed;
  const add = useSingleFlight(async () => {
    if (!cleaned) return;
    if (isHiddenTestMint(cleaned, allowTestMints)) {
      setStatus(t("mintTestMintNotAllowed"));
      return;
    }
    if (!(await setTrusted(cleaned, true))) return;
    await makeDefault?.(cleaned);
    onTrusted(cleaned);
  });
  return (
    <Stack gap="$md">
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
      <MintDiscovery
        query={mintUrl}
        preview={cleaned}
        onChoose={setMintUrl}
        exclude={exclude ? [exclude] : []}
        limit={exclude ? 3 : 10}
      />
      {cleaned ? (
        <>
          <Stack gap="$sm">
            <MintIdentity mint={cleaned} />
            <MintRatings mint={cleaned} />
          </Stack>
          <Text color="$colorMuted">{t("mintTrustInfo")}</Text>
          {makeDefault && <Text variant="label">{t("mintFirstDefault")}</Text>}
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
  );
}

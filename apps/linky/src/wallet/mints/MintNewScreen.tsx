import { MintInfoDisclosure } from "./MintInformation";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { MintDiscovery } from "./MintRatings";
import { issuerUrl } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useMintTrust } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";

import {
  formatMintLabel,
  isHiddenTestMint,
  isTestMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { Button, Section, Stack, Text, TextField } from "@linky-fit/ui";
import { TrustedChoices } from "./TrustedChoices";
import { useMintPicker } from "./useMintPicker";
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
  const picker = useMintPicker();
  return (
    <AppScreen route={ROUTE} onBack={picker.backToList}>
      <MintPicker
        picker={picker}
        onTrusted={(id) => replace({ kind: "mint", id })}
      />
    </AppScreen>
  );
}

export function MintPreview({
  initial,
  onTrusted,
}: {
  readonly initial: string;
  readonly onTrusted: (mint: string) => void;
}) {
  const picker = useMintPicker(initial);
  return <MintPicker picker={picker} onTrusted={onTrusted} />;
}

type MintPickerAction =
  | {
      readonly onTrusted: (mint: string) => void;
      readonly makeDefault?: never;
      readonly payment?: never;
    }
  | {
      readonly makeDefault: (mint: string) => Promise<void>;
      readonly onTrusted?: never;
      readonly payment?: never;
    }
  | {
      readonly onTrusted?: never;
      readonly makeDefault?: never;
      readonly payment: {
        readonly source: string;
        readonly firstDefault: boolean;
        readonly ready: boolean;
        readonly confirm: (mint: string) => Promise<void>;
      };
    };

export function MintPicker({
  picker,
  payment,
  makeDefault,
  onTrusted,
}: MintPickerAction & {
  readonly picker: ReturnType<typeof useMintPicker>;
}) {
  const { t } = useTranslation();
  const { allowTestMints } = useAllowTestMints();
  const { trusted, setTrusted } = useMintTrust();
  const { walletOpRunning } = useWalletOps();
  const setStatus = useSetStatus();
  const { ranked } = useMintDiscovery();
  const { mintUrl, selected } = picker;
  const parsed = trusted.includes(mintUrl)
    ? mintUrl
    : parseMintUrlInput(mintUrl);
  const cleaned = parsed === payment?.source ? null : parsed;
  const row = ranked.find((entry) => entry.mint === cleaned);
  const showDetails = selected || !!row;
  const trustedChoices = makeDefault && !mintUrl ? trusted : [];
  const alreadyTrusted = cleaned !== null && trusted.includes(cleaned);
  const add = useSingleFlight(async () => {
    if (!cleaned) return;
    if (isHiddenTestMint(cleaned, allowTestMints)) {
      setStatus(t("mintTestMintNotAllowed"));
      return;
    }
    if (payment) return payment.confirm(cleaned);
    if (!(await setTrusted(cleaned, true))) return;
    if (makeDefault) return makeDefault(cleaned);
    onTrusted(cleaned);
  });
  return (
    <Stack gap="$md">
      <TextField
        testID="mint-url"
        label={t("mintAddUrl")}
        value={mintUrl}
        onChangeText={picker.edit}
        onSubmitEditing={picker.expand}
        placeholder={t("mintSearch")}
        disabled={add.busy}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
      />
      {trustedChoices.length > 0 && (
        <Section title={t("mintTrusted")}>
          <TrustedChoices mints={trustedChoices} select={picker.choose} />
        </Section>
      )}
      <MintDiscovery
        query={mintUrl}
        preview={cleaned}
        onChoose={picker.choose}
        exclude={payment ? [payment.source] : trustedChoices}
        limit={payment || makeDefault ? 3 : 10}
      />
      {cleaned ? (
        <>
          <MintInfoDisclosure
            key={JSON.stringify([cleaned, showDetails])}
            mint={cleaned}
            preview={showDetails ? "selected" : "editing"}
            row={row}
          />
          <Text color="$colorMuted">{t("mintTrustInfo")}</Text>
          {(makeDefault || payment?.firstDefault) && (
            <Text variant="label">{t("mintFirstDefault")}</Text>
          )}
          {payment && (
            <Text $platform-web={{ wordBreak: "break-word" }}>
              {t("mintTrustSwapInfo")
                .replace("{source}", () => formatMintLabel(payment.source))
                .replace("{target}", () => formatMintLabel(cleaned))}
            </Text>
          )}
          <Button
            testID="mint-add-submit"
            loading={add.busy}
            onPress={() => void add.run()}
            disabled={walletOpRunning || add.busy || payment?.ready === false}
          >
            {t(
              payment
                ? "mintTrustAndSwap"
                : makeDefault && alreadyTrusted
                  ? "mintSetAsDefault"
                  : "mintTrust",
            )}
          </Button>
        </>
      ) : null}
    </Stack>
  );
}

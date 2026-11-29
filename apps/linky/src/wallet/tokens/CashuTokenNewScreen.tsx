import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { extractCashuTokenFromText } from "@linky-fit/linky-core/lib/tokenText";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { receiveTokenDraftAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { Button, Stack, TextField } from "@linky-fit/ui";
import { AppScreen } from "../../navigation/AppScreen";
import { useSingleFlight } from "../useSingleFlight";
import { useWalletCommands } from "../useWalletCommands";

const ROUTE = { kind: "cashuTokenNew" } as const;

/** Receives a pasted token: a complete token is received as soon as it lands in the field. */
export function CashuTokenNewScreen() {
  const { t } = useTranslation();
  const commands = useWalletCommands();
  const cashuIsBusy = useAtomValue(walletOpRunningAtom);
  const [draft, setDraft] = useAtom(receiveTokenDraftAtom);
  // The shared flow leaves the field alone for a token already saved; nothing terminal is worth a retry.
  const saveToken = (token: string) =>
    commands?.().saveCashuFromText(token, {
      navigateToTokens: true,
      onResolved: (resolution) => {
        if (resolution === "terminal")
          setDraft((current) =>
            current.includes(token.trim()) ? "" : current,
          );
      },
    });
  const save = useSingleFlight(async () => {
    const token = extractCashuTokenFromText(draft) ?? draft;
    if (!token.trim()) return;
    await saveToken(token);
  });
  // Before the wallet is ready the token stays in the field for Save.
  const receive = (token: string) => {
    setDraft(token);
    if (save.busy) return;
    void saveToken(token);
  };
  const onChange = (value: string) => {
    const token = cashuIsBusy ? null : extractCashuTokenFromText(value);
    if (token) receive(token);
    else setDraft(value);
  };
  return (
    <AppScreen route={ROUTE}>
      <Stack gap="$lg">
        <TextField
          multiline
          testID="token-paste-input"
          label={t("cashuToken")}
          value={draft}
          onChangeText={onChange}
          placeholder={t("cashuPasteManualHint")}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <Button
          testID="token-paste-save"
          loading={save.busy}
          onPress={() => void save.run()}
          disabled={!draft.trim() || cashuIsBusy || commands === null}
        >
          {t("cashuSave")}
        </Button>
      </Stack>
    </AppScreen>
  );
}

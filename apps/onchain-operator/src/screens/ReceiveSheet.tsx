import type { ReceiveReceipt } from "@linky-fit/linkshu";
import {
  Button,
  IconButton,
  Notice,
  Sheet,
  Stack,
  TextField,
} from "@linky-fit/ui";
import { Result } from "effect";
import { useState } from "react";
import { copy } from "../copy/en";
import { parseReceiveToken } from "../domain/wallet";
import { formatSats } from "../format";
import { pasteText } from "../platform/clipboard";
import { useAppServices } from "../services/react";

export function ReceiveSheet({ onClose }: { readonly onClose: () => void }) {
  const { wallet } = useAppServices();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [received, setReceived] = useState<Pick<
    ReceiveReceipt,
    "amount" | "mint"
  > | null>(null);
  const preview = parseReceiveToken(text);

  const change = (value: string) => {
    setText(value.trim());
    setError(undefined);
  };
  const paste = async () => {
    const value = await pasteText();
    if (value === null) setError(copy.wallet.pasteFailed);
    else change(value);
  };
  const receive = async () => {
    if (preview === null || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await wallet.receive(preview.token, "paste");
      if (Result.isFailure(result)) {
        setError(copy.wallet.receiveFailed(result.failure._tag));
        return;
      }
      const { amount, mint } = result.success;
      setReceived({ amount, mint });
      setText("");
    } catch {
      setError(copy.wallet.receiveUnavailable);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={copy.wallet.receiveCashu}
    >
      <Stack gap="$lg" paddingTop="$sm">
        {received === null ? (
          <>
            <TextField
              testID="receive-token"
              label={copy.wallet.tokenTitle}
              placeholder={copy.wallet.pasteToken}
              value={text}
              onChangeText={change}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              error={
                error ??
                (text && !preview ? copy.wallet.invalidToken : undefined)
              }
              hint={
                preview
                  ? copy.wallet.tokenPreview(
                      formatSats(preview.amount),
                      preview.mint,
                    )
                  : undefined
              }
              trailing={
                <IconButton
                  icon="ClipboardPaste"
                  size="sm"
                  accessibilityLabel={copy.wallet.paste}
                  disabled={busy}
                  onPress={() => void paste()}
                />
              }
            />
            <Button
              testID="receive-confirm"
              loading={busy}
              disabled={!preview}
              onPress={() => void receive()}
            >
              {copy.wallet.receive}
            </Button>
          </>
        ) : (
          <>
            <Notice
              tone="accent"
              icon="Check"
              title={copy.wallet.received(formatSats(received.amount))}
              description={received.mint}
            />
            <Button onPress={onClose}>{copy.wallet.done}</Button>
          </>
        )}
      </Stack>
    </Sheet>
  );
}

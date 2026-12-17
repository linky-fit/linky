import { Button, Notice, Sheet, Stack, TextField } from "@linky-fit/ui";
import { useState } from "react";
import { copy } from "../copy";
import { cashRequestMessage } from "../domain";
import { useAppServices } from "../services/react";
import { readCashForm } from "./cashForm";

/** Asks Fazole support for cash: the merchant enters the crowns, support gets a chat message. */
export function CashSheet({
  open,
  onOpenChange,
  shopName,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly shopName: string | null;
}) {
  const { supportChat } = useAppServices();
  const [amountText, setAmountText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [requested, setRequested] = useState(false);
  const form = readCashForm(amountText, submitted);

  const close = () => {
    onOpenChange(false);
    setAmountText("");
    setSubmitted(false);
    setFailed(false);
    setRequested(false);
  };

  const request = async () => {
    setSubmitted(true);
    if (form.amountCzk === null || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await supportChat.send(cashRequestMessage(shopName, form.amountCzk));
      setRequested(true);
    } catch (error) {
      console.warn("[fazole] cash request not sent", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={copy.cash.title}
    >
      <Stack gap="$lg" paddingTop="$sm" testID="cash-sheet">
        {requested ? (
          <Stack gap="$lg" testID="cash-requested">
            <Notice tone="accent" title={copy.cash.requested} />
            <Button testID="cash-close" onPress={close}>
              {copy.done}
            </Button>
          </Stack>
        ) : (
          <Stack gap="$lg" testID="cash-form">
            {failed ? (
              <Notice tone="danger" title={copy.cash.requestFailed} />
            ) : null}
            <TextField
              testID="cash-amount"
              label={copy.cash.amount}
              placeholder="100"
              value={amountText}
              onChangeText={setAmountText}
              onSubmitEditing={() => void request()}
              inputMode="decimal"
              trailing={copy.czk}
              error={form.amountError}
            />
            <Button
              testID="cash-request"
              icon="Banknote"
              loading={busy}
              onPress={() => void request()}
            >
              {copy.cash.submit}
            </Button>
          </Stack>
        )}
      </Stack>
    </Sheet>
  );
}

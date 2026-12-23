import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, Dialog, ListRow, Text, TextField } from "@linky-fit/ui";
import { useState } from "react";
import { useSingleFlight } from "./useSingleFlight";

const PAYMENT_LABEL_MAX_LENGTH = 140;

type SaveLabel = (label: string | null) => Promise<WriteOutcome>;

/** The user's label in a row of the payment history. */
export function PaymentLabelText({ label }: { readonly label: string | null }) {
  return label === null ? null : (
    <Text
      variant="label"
      bold
      color="$colorStrong"
      numberOfLines={2}
      testID="payment-label-text"
    >
      {label}
    </Text>
  );
}

/** The user's label on a payment's screen, or the way to add one; a press edits it. */
export function PaymentLabelRow({
  label,
  onSave,
}: {
  readonly label: string | null;
  readonly onSave: SaveLabel;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <ListRow
        icon="Pencil"
        title={label ?? t("paymentLabelAdd")}
        wrapTitle
        description={label === null ? undefined : t("paymentLabel")}
        chevron={false}
        onPress={() => setEditing(true)}
        testID="payment-label"
      />
      {editing ? (
        <PaymentLabelDialog
          label={label}
          onSave={onSave}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

function PaymentLabelDialog({
  label,
  onSave,
  onClose,
}: {
  readonly label: string | null;
  readonly onSave: SaveLabel;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(label ?? "");
  const [failed, setFailed] = useState(false);
  const save = useSingleFlight(async () => {
    setFailed(false);
    const outcome = await onSave(text.trim() || null);
    if (outcome.ok) onClose();
    else setFailed(true);
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("paymentLabel")}
      actions={
        <>
          <Button
            loading={save.busy}
            onPress={() => void save.run()}
            testID="payment-label-save"
          >
            {t("saveChanges")}
          </Button>
          <Button variant="secondary" onPress={onClose}>
            {t("cancel")}
          </Button>
        </>
      }
    >
      <TextField
        label={t("paymentLabel")}
        hideLabel
        hint={t("paymentLabelHint")}
        error={failed ? t("paymentLabelSaveFailed") : undefined}
        value={text}
        onChangeText={setText}
        maxLength={PAYMENT_LABEL_MAX_LENGTH}
        autoFocus
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="done"
        onSubmitEditing={() => void save.run()}
        testID="payment-label-input"
      />
    </Dialog>
  );
}

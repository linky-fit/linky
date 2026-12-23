import { useAtomValue } from "@linky-fit/linkstr-react";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import {
  Button,
  Stack,
  Text,
  useTourTarget,
  type IconName,
} from "@linky-fit/ui";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { AmountKeypad } from "./AmountKeypad";
import { PaymentNoteInput } from "./PaymentNoteInput";
import { useSingleFlight } from "./useSingleFlight";

/** An amount typed on the keypad and the send action, as the pay screens share them. */
export function PaymentAmountPanel({
  amount,
  amountHint,
  busy,
  header,
  note,
  notices,
  onAmountChange,
  onSubmit,
  submitDisabled,
  submitBlockedReason,
  submitIcon = "HandCoins",
  submitLabel,
  tourTarget,
}: {
  /** Sat, as the keypad input keeps it. */
  readonly amount: string;
  /** One quiet line under the amount, e.g. the fee; a blocked reason replaces it. */
  readonly amountHint?: ReactNode;
  /** A wallet operation or a lookup runs; the keypad and send wait for it. */
  readonly busy: boolean;
  readonly header: ReactNode;
  /** Shown under the amount when the payment can carry a note. */
  readonly note?:
    | {
        readonly maxLength: number;
        readonly onChange: (value: string) => void;
        readonly value: string;
      }
    | undefined;
  readonly notices?: ReactNode;
  readonly onAmountChange: Dispatch<SetStateAction<string>>;
  readonly onSubmit: () => Promise<void>;
  readonly submitDisabled: boolean;
  /** Why the amount cannot be sent, e.g. a balance too small. */
  readonly submitBlockedReason?: string | undefined;
  readonly submitIcon?: IconName;
  /** Pay when not given. */
  readonly submitLabel?: string;
  /** Registers the amount and keypad as this tour target. */
  readonly tourTarget?: string;
}) {
  const { t } = useTranslation();
  const input = useAmountInputKeypad({
    amount,
    onAmountChange,
    displayAmounts: useDisplayAmounts(),
    readClipboardText,
  });
  const send = useSingleFlight(onSubmit);
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const blockedReason =
    submitBlockedReason ??
    (walletOpRunning && busy && !send.busy ? t("walletBusy") : undefined);
  const target = useTourTarget(tourTarget);
  return (
    <Stack
      gap="$md"
      flexGrow={1}
      width="100%"
      maxWidth="$form"
      alignSelf="center"
      $wide={{ justifyContent: "center" }}
    >
      {header}
      {notices}
      <Stack ref={target} gap="$md" flexGrow={1} $wide={{ flexGrow: 0 }}>
        <AmountKeypad
          amount={amount}
          input={input}
          disabled={busy || send.busy}
          below={
            <>
              {/* Fixed height, so a blocked reason never moves the keys under a typing thumb. */}
              <Stack minHeight={32} justifyContent="center" alignItems="center">
                {blockedReason ? (
                  <Text
                    variant="caption"
                    bold
                    color="$danger"
                    textAlign="center"
                    numberOfLines={2}
                    testID="payment-blocked-reason"
                  >
                    {blockedReason}
                  </Text>
                ) : (
                  amountHint
                )}
              </Stack>
              {note ? <PaymentNoteInput {...note} /> : null}
            </>
          }
        />
        <Button
          icon={submitIcon}
          loading={busy || send.busy}
          disabled={busy || send.busy || submitDisabled}
          tooltip={blockedReason}
          testID="pay-send"
          onPress={() => void send.run()}
        >
          {submitLabel ?? t("paySend")}
        </Button>
      </Stack>
    </Stack>
  );
}

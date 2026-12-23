import { Button, type ButtonProps } from "@linky-fit/ui";
import { useSingleFlight } from "./useSingleFlight";

/** Pays on one tap: loading until `onPay` settles, so a double tap pays once. */
export function PayButton({
  onPay,
  ...button
}: Omit<ButtonProps, "onPress"> & {
  readonly onPay: () => Promise<void> | void;
}) {
  const payment = useSingleFlight(async () => {
    await onPay();
  });
  const busy = !!button.loading || payment.busy;
  return (
    <Button
      {...button}
      loading={busy}
      disabled={busy || !!button.disabled}
      onPress={() => void payment.run()}
    />
  );
}

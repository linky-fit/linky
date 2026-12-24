import { Button, type ButtonProps } from "@linky-fit/ui";
import { canWriteNfc } from "./nfc";

export function NfcWriteButton(props: Omit<ButtonProps, "icon" | "variant">) {
  if (!canWriteNfc()) return null;
  return <Button variant="secondary" icon="Radio" {...props} />;
}

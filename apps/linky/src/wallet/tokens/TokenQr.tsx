import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, QRCode, Text } from "@linky-fit/ui";
import { Component, useState, type ReactNode } from "react";

/** Shows `fallback` instead of a QR code its payload does not fit. */
class QrFits extends Component<
  { readonly children: ReactNode; readonly fallback: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** A token's QR code behind a tap, so the secret is not on screen until asked for; a tap on the code copies the token. */
export function TokenQr({
  tokenText,
  copyText,
}: {
  readonly tokenText: string;
  readonly copyText: (text: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const payload = tokenText.trim();
  if (!visible)
    return (
      <Button
        variant="secondary"
        testID="token-qr-show"
        onPress={() => setVisible(true)}
        disabled={!payload}
      >
        {t("cashuShowTokenQr")}
      </Button>
    );
  return (
    <QrFits
      fallback={
        <Text color="$colorMuted">{t("cashuTokenStaticQrUnavailable")}</Text>
      }
    >
      <QRCode
        value={payload}
        testID="token-qr"
        accessibilityLabel={t("copy")}
        tooltip={t("copy")}
        onPress={() => void copyText(payload)}
      />
    </QrFits>
  );
}

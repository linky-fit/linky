import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, ListRow, Sheet, Stack, Text } from "@linky-fit/ui";
import { useState } from "react";
import { modulePort, type SignerApp } from "../../platform/nip55Port";

export function SignerPicker({
  onboarding = false,
  reconnect = false,
  disabled = false,
  onSelect,
}: {
  readonly onboarding?: boolean;
  readonly reconnect?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: (app: SignerApp) => void;
}) {
  const { t } = useTranslation();
  const [apps, setApps] = useState<readonly SignerApp[]>([]);
  const [visible, setVisible] = useState(false);
  const port = modulePort;
  if (!port) return null;
  const open = async () => {
    setApps(await port.signers().catch(() => []));
    setVisible(true);
  };
  return (
    <>
      {onboarding ? (
        <Text
          role="link"
          variant="caption"
          color="$accentText"
          alignSelf="center"
          paddingVertical="$sm"
          onPress={open}
        >
          {t("signerConnect")}
        </Text>
      ) : (
        <Button variant="secondary" disabled={disabled} onPress={open}>
          {t(reconnect ? "signerReconnect" : "signerConnect")}
        </Button>
      )}
      <Sheet open={visible} onOpenChange={setVisible} title={t("signerChoose")}>
        <Stack gap="$md">
          {apps.length ? (
            <>
              {onboarding && <Text>{t("signerNewWallet")}</Text>}
              <Text color="$colorMuted">{t("signerPermissions")}</Text>
              {apps.map((app) => (
                <ListRow
                  key={app.packageName}
                  icon="KeyRound"
                  title={app.label}
                  description={app.packageName}
                  onPress={() => {
                    setVisible(false);
                    onSelect(app);
                  }}
                />
              ))}
            </>
          ) : (
            <Text>{t("signerMissing")}</Text>
          )}
        </Stack>
      </Sheet>
    </>
  );
}

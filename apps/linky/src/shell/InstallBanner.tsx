import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Card,
  Divider,
  Icon,
  Image,
  ListRow,
  Row,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { browserDevicePlatform } from "../platform/device.web";
import { useInstallPwaBanner } from "../platform/useInstallPwaBanner.web";

const device = { native: false, devicePlatform: browserDevicePlatform };

/** The Vite app's install banner: how to add Linky to the home screen, with the browser's own prompt where it has one. */
export function InstallBanner() {
  const { t } = useTranslation();
  const banner = useInstallPwaBanner(device);
  if (!banner.visible) return null;

  const dismiss = () => {
    reportAppLog({
      tag: "installBanner.dismissed",
      summary: "Install banner dismissed",
      payload: {},
    });
    banner.dismiss();
  };
  const install = () => {
    reportAppLog({
      tag: "installBanner.prompted",
      summary: "Browser install prompt opened from the install banner",
      payload: {},
    });
    void banner.install();
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      title={t("installPwaTitle")}
    >
      <Stack gap="$lg">
        <Card backgroundColor="$surfaceRaised">
          <Row>
            <Image
              src="/pwa-192x192.png"
              width="$row"
              height="$row"
              borderRadius="$card"
              aria-hidden
            />
            <Stack flex={1} gap="$xxs">
              <Text variant="title">Linky</Text>
              <Text variant="caption" color="$colorMuted">
                {banner.appDomain}
              </Text>
            </Stack>
            {banner.canPromptNative ? (
              <Button onPress={install} loading={banner.prompting}>
                {t("installPwaInstall")}
              </Button>
            ) : null}
          </Row>
        </Card>

        <Text color="$colorMuted">{t(banner.intro)}</Text>

        {banner.canPromptNative ? null : (
          <>
            <Divider />
            <Stack gap="$none">
              {banner.steps.map((step) => (
                <ListRow
                  key={step.text}
                  leading={
                    <Stack
                      width="$iconXl"
                      height="$iconXl"
                      alignItems="center"
                      justifyContent="center"
                      borderRadius="$control"
                      backgroundColor="$infoSoft"
                    >
                      <Icon name={step.icon} size="lg" color="$infoText" />
                    </Stack>
                  }
                  title={<Text>{t(step.text)}</Text>}
                />
              ))}
            </Stack>
          </>
        )}

        <Button variant="secondary" onPress={dismiss}>
          {t("installPwaDismiss")}
        </Button>
      </Stack>
    </Sheet>
  );
}

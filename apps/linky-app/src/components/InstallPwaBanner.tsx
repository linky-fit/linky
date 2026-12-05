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
import React from "react";
import { useInstallPwaBanner } from "@linky-fit/linky/platform/useInstallPwaBanner.web";
import { isNativePlatform, webTelemetryFacts } from "../platform/runtime";

import type { Translate } from "@linky-fit/linky-core/i18n/index";

interface InstallPwaBannerProps {
  t: Translate;
}

export const InstallPwaBanner: React.FC<InstallPwaBannerProps> = ({ t }) => {
  const {
    visible,
    prompting,
    canPromptNative,
    intro,
    steps,
    appDomain,
    install,
    dismiss,
  } = useInstallPwaBanner({
    native: isNativePlatform(),
    facts: webTelemetryFacts,
  });

  if (!visible) return null;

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
                {appDomain}
              </Text>
            </Stack>
            {canPromptNative ? (
              <Button
                onPress={() => {
                  void install();
                }}
                loading={prompting}
              >
                {t("installPwaInstall")}
              </Button>
            ) : null}
          </Row>
        </Card>

        <Text color="$colorMuted">{t(intro)}</Text>

        {canPromptNative ? null : (
          <>
            <Divider />
            <Stack gap="$none">
              {steps.map((step) => (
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
};

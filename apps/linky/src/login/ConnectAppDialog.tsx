import { useAtom, RegistryContext } from "@linky-fit/linkstr-react";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  appConnectionRequestAtom,
  type AppConnectionRequest,
} from "@linky-fit/linky-core/state/connectedApps/server";
import { removeConnectedApp } from "@linky-fit/linky-core/state/connectedApps/store";
import { Button, Dialog, Icon, Pill, Row, Stack, Text } from "@linky-fit/ui";
import { useContext } from "react";
import { LoginIconRing } from "./LoginIconRing";

const ignoreDismiss = () => {};

/** Asks before a `nostrconnect://` link becomes a connected app; nothing is sent until the user connects it. */
export function ConnectAppDialog({
  request,
}: {
  readonly request: AppConnectionRequest;
}) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const setStatus = useSetStatus();
  const [, setRequest] = useAtom(appConnectionRequestAtom);
  const { id, link, phase } = request;
  const app = link.name?.trim() || t("connectedAppUnnamed");
  const sending = phase === "sending";
  const close = async () => {
    setRequest(null);
    if (sending && !(await removeConnectedApp(registry, id, "user")))
      setStatus(t("connectedAppsNotSaved"));
  };

  if (phase !== "confirm" && phase !== "sending") {
    const connected = phase === "connected";
    const title = connected
      ? t("connectedAppConnected").replace("{app}", app)
      : t(
          phase === "undelivered"
            ? "connectAppUndelivered"
            : "connectedAppsNotSaved",
        );
    return (
      <Dialog
        open
        testID="connect-app"
        onOpenChange={close}
        title={title}
        hideTitle
        actions={
          <Button variant="secondary" onPress={close} testID="connect-app-done">
            {t("close")}
          </Button>
        }
      >
        <Stack alignItems="center" gap="$sm">
          <Stack marginBottom="$sm">
            <LoginIconRing icon={connected ? "LockOpen" : "ShieldAlert"} />
          </Stack>
          <Text variant="heading" textAlign="center" role="status">
            {title}
          </Text>
          {connected ? (
            <Text variant="caption" color="$colorMuted" textAlign="center">
              {t("connectAppKeepOpen")}
            </Text>
          ) : null}
        </Stack>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      testID="connect-app"
      onOpenChange={ignoreDismiss}
      title={app}
      hideTitle
      actions={
        <>
          <Button
            loading={sending}
            testID="connect-app-confirm"
            onPress={() => setRequest({ ...request, phase: "sending" })}
          >
            {t("connectAppConfirm")}
          </Button>
          <Button variant="secondary" onPress={close}>
            {t("payCancel")}
          </Button>
        </>
      }
    >
      <Stack gap="$lg">
        <Stack alignItems="center" gap="$xs">
          <Stack marginBottom="$sm">
            <LoginIconRing icon="KeyRound" />
          </Stack>
          <Text eyebrow>{t("connectAppTo")}</Text>
          <Text variant="title" textAlign="center" numberOfLines={2}>
            {app}
          </Text>
          {link.url ? (
            <Text color="$colorMuted" textAlign="center" numberOfLines={2}>
              {link.url}
            </Text>
          ) : null}
          <Row justifyContent="center" marginTop="$xs">
            <Pill
              size="sm"
              tone="neutral"
              leading={
                <Icon name="ShieldAlert" size="sm" color="$colorMuted" />
              }
              label={t("siteLoginUnverified")}
            />
          </Row>
        </Stack>
        <Row alignItems="flex-start" gap="$sm">
          <Icon name="ShieldCheck" size="sm" color="$colorMuted" />
          <Text variant="caption" color="$colorMuted" flex={1}>
            {t("connectAppAllows")}
          </Text>
        </Row>
        <Row alignItems="flex-start" gap="$sm">
          <Icon name="ShieldAlert" size="sm" color="$colorMuted" />
          <Text variant="caption" color="$colorMuted" flex={1}>
            {t("connectAppStartedHere")}
          </Text>
        </Row>
      </Stack>
    </Dialog>
  );
}

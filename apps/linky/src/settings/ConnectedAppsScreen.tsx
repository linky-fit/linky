import {
  RegistryContext,
  useAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  openPairingAtom,
  type OpenPairing,
} from "@linky-fit/linky-core/state/connectedApps/server";
import {
  connectedAppsAtom,
  removeConnectedApp,
} from "@linky-fit/linky-core/state/connectedApps/store";
import { recommendedRelaysAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { externalSignerAtom } from "@linky-fit/linky-core/state/session/session";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  Button,
  Card,
  EmptyState,
  ListRow,
  QRCode,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useContext } from "react";
import { useConnectedAppLabel } from "../login/useConnectedAppLabel";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { ScanButton } from "../scan/ScanButton";
import { useSingleFlight } from "../wallet/useSingleFlight";

const ROUTE = { kind: "settingsConnectedApps" } as const;

/** The one-use `bunker://` link, answered as long as it is on screen. */
function PairingCard({ notSaved, uri }: OpenPairing) {
  const { t } = useTranslation();
  const copyText = useCopyText();
  return (
    <Card gap="$md" padding="$lg" alignItems="center">
      <Text variant="caption" color="$colorMuted" textAlign="center">
        {t("connectedAppsLinkHint")}
      </Text>
      <QRCode
        value={uri}
        accessibilityLabel={t("connectedAppsCreateLink")}
        badge="Copy"
        onPress={() => void copyText(uri)}
        testID="connected-apps-qr"
      />
      <Button
        icon="Copy"
        onPress={() => void copyText(uri)}
        testID="connected-apps-copy"
      >
        {t("copy")}
      </Button>
      <Text variant="caption" color="$colorMuted" role="status">
        {t(notSaved ? "connectedAppsNotSaved" : "connectedAppsLinkWaiting")}
      </Text>
    </Card>
  );
}

function ConnectedApps() {
  const { t } = useTranslation();
  const labelOf = useConnectedAppLabel();
  const registry = useContext(RegistryContext);
  const pushToast = usePushToast();
  const { createSignerPairing } = useLinkstrCommands();
  const { config } = useAtomValue(platformAtom);
  const recommended = useAtomValue(recommendedRelaysAtom);
  const apps = useAtomValue(connectedAppsAtom);
  const [pairing, setPairing] = useAtom(openPairingAtom);
  useFocusEffect(useCallback(() => () => setPairing(null), [setPairing]));

  const createLink = useSingleFlight(async () => {
    const created = await createSignerPairing(
      makeNostrRelays(config.nostrRelays).recommendedNostrRelays(recommended),
    );
    if (created._tag === "Success") setPairing(created.value);
  });

  return (
    <Stack gap="$lg">
      <Text color="$colorSubtle">{t("connectedAppsIntro")}</Text>
      <Text variant="caption" color="$colorMuted">
        {t("connectAppAllows")}
      </Text>
      {pairing === null ? (
        <Button
          icon="QrCode"
          loading={createLink.busy}
          onPress={() => void createLink.run()}
          testID="connected-apps-create-link"
        >
          {t("connectedAppsCreateLink")}
        </Button>
      ) : (
        <PairingCard {...pairing} />
      )}
      <Section title={t("connectedApps")} grouped>
        {apps.length === 0 ? (
          <ListRow icon="KeyRound" title={t("connectedAppsEmpty")} />
        ) : (
          apps.map((app) => (
            <ListRow
              key={app.id}
              icon="KeyRound"
              title={labelOf(app).name}
              description={labelOf(app).detail}
              testID="connected-app"
              trailing={
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    const removed = await removeConnectedApp(
                      registry,
                      app.id,
                      "user",
                    );
                    pushToast(
                      removed
                        ? t("connectedAppDisconnected").replace(
                            "{app}",
                            labelOf(app).name,
                          )
                        : t("connectedAppsNotSaved"),
                    );
                  }}
                >
                  {t("connectedAppDisconnect")}
                </Button>
              }
            />
          ))
        )}
      </Section>
    </Stack>
  );
}

/** The Nostr apps logged in with this identity over NIP-46, and the link that connects another one. */
export function ConnectedAppsScreen() {
  const { t } = useTranslation();
  const external = useAtomValue(externalSignerAtom) !== null;
  return (
    <AppScreen
      route={ROUTE}
      trailing={external ? undefined : <ScanButton entryPoint="contacts" />}
    >
      {external ? (
        <EmptyState icon="KeyRound" title={t("connectedAppsExternalSigner")} />
      ) : (
        <ConnectedApps />
      )}
    </AppScreen>
  );
}

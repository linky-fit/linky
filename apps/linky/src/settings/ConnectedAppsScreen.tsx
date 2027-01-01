import {
  useAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  openPairingAtom,
  type OpenPairing,
} from "@linky-fit/linky-core/state/connectedApps/server";
import { connectedAppsAtom } from "@linky-fit/linky-core/state/connectedApps/store";
import { recommendedRelaysAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { externalSignerAtom } from "@linky-fit/linky-core/state/session/session";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  Button,
  EmptyState,
  ListRow,
  LoadingState,
  QRCode,
  Section,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { useConnectedAppLabel } from "../login/useConnectedAppLabel";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { ScanButton } from "../scan/ScanButton";
import { useSingleFlight } from "../wallet/useSingleFlight";

const ROUTE = { kind: "settingsConnectedApps" } as const;

const ignoreDismiss = () => {};

/** The one-use `bunker://` link, answered as long as it is on screen. */
function PairingLink({
  notSaved,
  uri,
  onCancel,
}: OpenPairing & { readonly onCancel: () => void }) {
  const { t } = useTranslation();
  const copyText = useCopyText();
  return (
    <Stack gap="$lg" alignItems="center">
      <Stack gap="$sm">
        {(["connectedAppsLinkHint", "connectedAppsLinkAllows"] as const).map(
          (key) => (
            <Text
              key={key}
              variant="label"
              fontWeight="$regular"
              color="$colorMuted"
            >
              {t(key)}
            </Text>
          ),
        )}
      </Stack>
      <QRCode
        value={uri}
        accessibilityLabel={t("connectedAppsLink")}
        badge="Copy"
        onPress={() => void copyText(uri)}
        testID="connected-apps-qr"
      />
      <Text variant="label" textAlign="center" role="status">
        {t(notSaved ? "connectedAppsNotSaved" : "connectedAppsLinkWaiting")}
      </Text>
      <Stack gap="$sm" alignSelf="stretch">
        <Button
          icon="Copy"
          onPress={() => void copyText(uri)}
          testID="connected-apps-copy"
        >
          {t("copy")}
        </Button>
        <Button
          variant="secondary"
          onPress={onCancel}
          testID="connected-apps-cancel"
        >
          {t("cancel")}
        </Button>
      </Stack>
    </Stack>
  );
}

function ConnectedApps() {
  const { t } = useTranslation();
  const labelOf = useConnectedAppLabel();
  const { push } = useNavigate();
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
  const createButton = (
    <Button
      icon="QrCode"
      loading={createLink.busy}
      onPress={() => void createLink.run()}
      testID="connected-apps-create-link"
    >
      {t("connectedAppsCreateLink")}
    </Button>
  );

  return (
    <>
      {apps === null ? (
        <LoadingState label={t("loading")} />
      ) : apps.length === 0 ? (
        <EmptyState
          icon="KeyRound"
          title={t("connectedAppsEmpty")}
          description={t("connectedAppsEmptyHint")}
          action={createButton}
        />
      ) : (
        <Stack gap="$lg">
          <Section grouped>
            {apps.map((app) => {
              const { detail, name } = labelOf(app);
              return (
                <ListRow
                  key={app.id}
                  title={name}
                  description={detail}
                  testID="connected-app"
                  onPress={() =>
                    push({ kind: "settingsConnectedApp", id: app.id })
                  }
                />
              );
            })}
          </Section>
          {createButton}
        </Stack>
      )}
      <Sheet
        open={pairing !== null}
        // Closing it ends the link, so a stray tap after copying must not.
        onOpenChange={ignoreDismiss}
        title={t("connectedAppsLink")}
      >
        {pairing ? (
          <PairingLink {...pairing} onCancel={() => setPairing(null)} />
        ) : null}
      </Sheet>
    </>
  );
}

/** The Nostr apps logged in with this identity over NIP-46, and the link that connects another one. */
export function ConnectedAppsScreen() {
  const { t } = useTranslation();
  const external = useAtomValue(externalSignerAtom) !== null;
  return (
    <AppScreen
      route={ROUTE}
      content={
        // A size below the other titles, which Czech and Slovak need to fit beside two buttons.
        <Text
          bold
          role="heading"
          color="$colorStrong"
          aria-label={t("connectedAppsTitle")}
          numberOfLines={1}
        >
          {t("connectedAppsTitle")}
        </Text>
      }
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

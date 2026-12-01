import { useAtomValue } from "@linky-fit/linkstr-react";
import { normalizeEvoluRelayUrl } from "@linky-fit/linksync/evolu";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { deriveEvoluServerState } from "@linky-fit/linky-core/lib/evoluServerState";
import {
  retryQuotaSync,
  useOpenedEvolu,
} from "@linky-fit/linky-core/react/settings/evolu";
import {
  useEvoluErrorType,
  useEvoluReloadRequired,
  useEvoluSettings,
} from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { evoluSyncStatus } from "@linky-fit/linky-core/utils/connectionStatus";
import { formatEvoluRowCount } from "@linky-fit/linky-core/utils/evoluRowCount";
import {
  Button,
  EmptyState,
  Form,
  IconButton,
  ListRow,
  LoadingState,
  Notice,
  Pill,
  Section,
  Stack,
  StatusDot,
  SubmitButton,
  Switch,
  Text,
  TextField,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { useGoneAfterFound } from "./useGoneAfterFound";

/** Why Evolu does not sync: a relay's quota or another error. */
export function EvoluSyncErrorNotice() {
  const errorType = useEvoluErrorType();
  const { t } = useTranslation();
  if (!errorType) return null;
  return (
    <Notice
      tone="danger"
      title={t(
        errorType === "ProtocolQuotaError"
          ? "evoluQuotaExceeded"
          : "evoluSyncError",
      )}
    />
  );
}

/**
 * A changed relay list asks for a restart, which waits for running wallet
 * work; a quota error asks for another relay and retries the blocked owners.
 */
export function EvoluReloadNotice() {
  const errorType = useEvoluErrorType();
  const reloadRequired = useEvoluReloadRequired();
  const { evolu, run } = useOpenedEvolu();
  const { lifecycle } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  if (!reloadRequired && errorType !== "ProtocolQuotaError") return null;
  return (
    <Notice
      tone="accent"
      title={t(
        reloadRequired ? "evoluServersReloadHint" : "evoluQuotaRecoveryHint",
      )}
      action={{
        label: t(
          reloadRequired ? "evoluServersReloadButton" : "evoluRetrySync",
        ),
        onPress: () => {
          if (reloadRequired) {
            reportAppLog({
              tag: "EvoluSyncRetry",
              summary: "Reloading to apply Evolu server changes",
              payload: { errorType, settingsChanged: true },
            });
            lifecycle.reload();
            return;
          }
          const owners = retryQuotaSync(evolu, run.deps.syncState.get());
          reportAppLog({
            tag: "EvoluSyncRetry",
            summary: `Requested sync retry for ${owners.length} quota-blocked owners`,
            payload: { errorType, settingsChanged: false, owners },
          });
        },
      }}
    />
  );
}

const serverStatus = (
  settings: ReturnType<typeof useEvoluSettings>,
  url: string,
) =>
  evoluSyncStatus[
    deriveEvoluServerState({
      evoluHasError: settings.evoluHasError,
      isOffline: settings.isEvoluServerOffline(url),
      state: settings.evoluServerStatusByUrl[url],
      syncOwnerId: settings.syncOwnerId,
    })
  ];

/** The device's Evolu relays, the account's shards, the local data and clearing it. */
export function EvoluServersScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const settings = useEvoluSettings();
  const counts = Object.values(settings.evoluTableCounts);
  const totalCurrentRows = counts.reduce<number | null>(
    (sum, count) => (sum === null || count === null ? null : sum + count),
    counts.length ? 0 : null,
  );
  return (
    <AppScreen
      route={{ kind: "evoluServers" }}
      trailing={
        <IconButton
          icon="Plus"
          size="sm"
          variant="ghost"
          accessibilityLabel={t("evoluAddServerLabel")}
          testID="evolu-server-add"
          onPress={() => push({ kind: "evoluServerNew" })}
        />
      }
    >
      <Stack gap="$lg">
        <EvoluSyncErrorNotice />
        <EvoluReloadNotice />
        {settings.evoluServerUrls.every(settings.isEvoluServerOffline) ? (
          <Notice tone="accent" title={t("evoluNoBackupWarning")} />
        ) : null}
        {settings.evoluServerUrls.length === 0 ? (
          <EmptyState title={t("evoluServersEmpty")} />
        ) : (
          <Section grouped>
            <Stack testID="evolu-server-list" gap="$none">
              {settings.evoluServerUrls.map((url) => {
                const status = serverStatus(settings, url);
                return (
                  <ListRow
                    key={url}
                    title={url}
                    testID="open-evoluServer"
                    description={
                      settings.isEvoluServerRecommended(url) ? (
                        <Pill size="sm" label={t("relayRecommended")} />
                      ) : undefined
                    }
                    value={t(status.labelKey)}
                    trailing={
                      <StatusDot
                        tone={status.tone}
                        accessibilityLabel={t(status.labelKey)}
                      />
                    }
                    onPress={() => push({ kind: "evoluServer", id: url })}
                  />
                );
              })}
            </Stack>
          </Section>
        )}

        <Section grouped title={t("evoluShards")}>
          {settings.evoluShards.map((shard) => (
            <ListRow
              key={shard.scope}
              title={shard.scope}
              value={`${shard.index} · ${shard.visibleOwnerIds.length} ${t("evoluShardVisibleCount").toLowerCase()}`}
            />
          ))}
          <ListRow
            title={t("evoluSyncedOwners")}
            value={settings.evoluSyncOwnerIds.length}
            testID="evoluSyncedOwners"
          />
        </Section>

        <Section grouped title={t("evoluRowCounts")}>
          <ListRow
            title={t("evoluData")}
            value={formatEvoluRowCount(t, totalCurrentRows)}
            testID="evoluData"
            onPress={() => push({ kind: "evoluCurrentData" })}
          />
          <ListRow
            title={t("evoluHistory")}
            value={formatEvoluRowCount(t, settings.evoluHistoryCount)}
            testID="evoluHistory"
            onPress={() => push({ kind: "evoluHistoryData" })}
          />
          <ListRow
            icon="MessageCircle"
            title={t("chatStorage")}
            testID="open-chat-storage"
            onPress={() => push({ kind: "chatStorage" })}
          />
        </Section>

        <Button
          testID="evolu-clear-database"
          onPress={settings.requestClearDatabase}
          disabled={settings.evoluErrorType === "ProtocolQuotaError"}
          loading={settings.evoluWipeStorageIsBusy}
          variant={settings.clearDatabaseArmed ? "danger" : "secondary"}
        >
          {t("evoluClearDatabase")}
        </Button>
      </Stack>
    </AppScreen>
  );
}

const urlOf = (url: string) => url;

/** One Evolu relay: its sync state, taking it offline, and removing it unless recommended. */
export function EvoluServerScreen() {
  const { t } = useTranslation();
  const route = useRoute("evoluServer");
  const configured = useAtomValue(evoluServersAtom).configuredUrls;
  const server = useRouteItem("evoluServer", "id", configured, urlOf);
  const { replace } = useNavigate();
  const removed = useGoneAfterFound(server);
  if (removed) return null;
  if (route === null || server._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "evoluServers" })}
      />
    );
  return (
    <AppScreen route={route}>
      {server._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <EvoluServerBody
          url={server.value}
          onRemoved={() => replace({ kind: "evoluServers" })}
        />
      )}
    </AppScreen>
  );
}

function EvoluServerBody({
  url,
  onRemoved,
}: {
  readonly url: string;
  readonly onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const settings = useEvoluSettings();
  const setStatus = useSetStatus();
  const removeAction = useArmedAction(() => setStatus(t("deleteArmedHint")));
  const offline = settings.isEvoluServerOffline(url);
  const status = serverStatus(settings, url);
  const remove = () => {
    settings.setEvoluServerOffline(url, false);
    settings.saveEvoluServerUrls(
      settings.evoluServerUrls.filter(
        (configured) => configured.toLowerCase() !== url.toLowerCase(),
      ),
    );
    onRemoved();
  };
  return (
    <Stack gap="$lg">
      <EvoluSyncErrorNotice />
      <EvoluReloadNotice />
      <ListRow
        title={url}
        trailing={
          <StatusDot
            tone={status.tone}
            accessibilityLabel={t(status.labelKey)}
          />
        }
      />
      <ListRow
        title={t("evoluSyncLabel")}
        value={t(status.labelKey)}
        testID="evoluSyncLabel"
      />
      <ListRow
        title={t("evoluServerOfflineLabel")}
        testID="evoluServerOfflineLabel"
        trailing={
          <Switch
            accessibilityLabel={t("evoluServerOfflineLabel")}
            value={offline}
            onValueChange={(value) =>
              settings.setEvoluServerOffline(url, value)
            }
          />
        }
      />
      {settings.isEvoluServerRecommended(url) ? (
        <Text variant="label" color="$colorMuted">
          {t("relayRecommendedNote")}
        </Text>
      ) : (
        <Button
          testID="evolu-server-remove"
          onPress={() => removeAction.confirm(remove)}
          variant={removeAction.armed ? "danger" : "secondary"}
        >
          {t("evoluServerRemove")}
        </Button>
      )}
    </Stack>
  );
}

/** Adds an Evolu relay to this device's list; the next start syncs through it. */
export function EvoluServerNewScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const { replace } = useNavigate();
  const settings = useEvoluSettings();
  const newUrl = settings.newEvoluServerUrl;
  const setNewUrl = settings.setNewEvoluServerUrl;
  const add = () => {
    const normalized = normalizeEvoluRelayUrl(newUrl);
    if (!normalized) {
      pushToast(t("evoluAddServerInvalid"));
      return;
    }
    if (
      settings.evoluServerUrls.some(
        (configured) => configured.toLowerCase() === normalized.toLowerCase(),
      )
    ) {
      pushToast(t("evoluAddServerAlready"));
      replace({ kind: "evoluServers" });
      return;
    }
    settings.saveEvoluServerUrls([...settings.evoluServerUrls, normalized]);
    setNewUrl("");
    settings.setStatus(t("evoluAddServerSaved"));
    replace({ kind: "evoluServers" });
  };
  return (
    <AppScreen route={{ kind: "evoluServerNew" }}>
      <Form onSubmit={add}>
        <TextField
          label={t("evoluAddServerLabel")}
          id="evoluServerUrl"
          testID="evolu-server-url"
          value={newUrl}
          onChangeText={setNewUrl}
          placeholder="wss://..."
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <SubmitButton
          disabled={!normalizeEvoluRelayUrl(newUrl)}
          testID="evolu-server-save"
        >
          {t("evoluAddServerButton")}
        </SubmitButton>
      </Form>
    </AppScreen>
  );
}

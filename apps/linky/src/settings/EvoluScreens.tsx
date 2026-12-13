import { normalizeEvoluRelayUrl } from "@linky-fit/linksync/evolu";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { deriveEvoluServerState } from "@linky-fit/linky-core/lib/evoluServerState";
import * as Evolu from "@linky-fit/linky-core/react/settings/evolu";
import * as ES from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { evoluSyncStatus } from "@linky-fit/linky-core/utils/connectionStatus";
import { formatEvoluRowCount } from "@linky-fit/linky-core/utils/evoluRowCount";
import * as S from "./shared";

const { Button, EmptyState, ListRow, Notice, Pill, Section, Stack, Text } =
  S.UI;
const { useAtomValue } = S.LReact;

function EvoluNotices() {
  const err = ES.useEvoluErrorType();
  const rel = ES.useEvoluReloadRequired();
  const { evolu, run } = Evolu.useOpenedEvolu();
  const { lifecycle } = useAtomValue(S.platformAtom);
  const { t } = S.useTranslation();
  const onPress = () => {
    if (rel) {
      reportAppLog({
        tag: "EvoluSyncRetry",
        summary: "Reloading to apply Evolu server changes",
        payload: { errorType: err, settingsChanged: true },
      });
      return lifecycle.reload();
    }
    const owners = Evolu.retryQuotaSync(evolu, run.deps.syncState.get());
    reportAppLog({
      tag: "EvoluSyncRetry",
      summary: `Requested sync retry for ${owners.length} quota-blocked owners`,
      payload: { errorType: err, settingsChanged: false, owners },
    });
  };
  const errT = t(
    err === "ProtocolQuotaError" ? "evoluQuotaExceeded" : "evoluSyncError",
  );
  const act = {
    label: t(rel ? "evoluServersReloadButton" : "evoluRetrySync"),
    onPress,
  };
  const hint = t(rel ? "evoluServersReloadHint" : "evoluQuotaRecoveryHint");
  return (
    <>
      {err ? <Notice tone="danger" title={errT} /> : null}
      {rel || err === "ProtocolQuotaError" ? (
        <Notice tone="accent" title={hint} action={act} />
      ) : null}
    </>
  );
}

const statusOf = (s: ReturnType<typeof ES.useEvoluSettings>, url: string) =>
  evoluSyncStatus[
    deriveEvoluServerState({
      evoluHasError: s.evoluHasError,
      isOffline: s.isEvoluServerOffline(url),
      state: s.evoluServerStatusByUrl[url],
      syncOwnerId: s.syncOwnerId,
    })
  ];

export function EvoluServersScreen() {
  const { t } = S.useTranslation();
  const { push } = S.useNavigate();
  const s = ES.useEvoluSettings();
  const counts = Object.values(s.evoluTableCounts);
  const total = counts.reduce<number | null>(
    (a, n) => (a === null || n === null ? null : a + n),
    counts.length ? 0 : null,
  );
  const visWord = t("evoluShardVisibleCount").toLowerCase();
  const urls = s.evoluServerUrls;
  const add = S.addBtn(t("evoluAddServerLabel"), "evolu-server-add", () =>
    push({ kind: "evoluServerNew" }),
  );
  const recPill = <Pill size="sm" label={t("relayRecommended")} />;
  const dataVal = formatEvoluRowCount(t, total);
  const histVal = formatEvoluRowCount(t, s.evoluHistoryCount);
  const noBk = urls.every(s.isEvoluServerOffline);
  const clrDis = s.evoluErrorType === "ProtocolQuotaError";
  return (
    <S.AppScreen route={{ kind: "evoluServers" }} trailing={add}>
      <Stack gap="$lg">
        <EvoluNotices />
        {noBk ? (
          <Notice tone="accent" title={t("evoluNoBackupWarning")} />
        ) : null}
        {urls.length === 0 ? (
          <EmptyState title={t("evoluServersEmpty")} />
        ) : (
          <Section grouped>
            <Stack testID="evolu-server-list" gap="$none">
              {urls.map((url) => {
                const st = statusOf(s, url);
                const lbl = t(st.labelKey);
                const desc = s.isEvoluServerRecommended(url)
                  ? recPill
                  : undefined;
                const go = () => push({ kind: "evoluServer", id: url });
                return (
                  <ListRow
                    key={url}
                    title={url}
                    testID="open-evoluServer"
                    description={desc}
                    value={lbl}
                    trailing={S.dot(st.tone, lbl)}
                    onPress={go}
                  />
                );
              })}
            </Stack>
          </Section>
        )}
        <Section grouped title={t("evoluShards")}>
          {s.evoluShards.map((sh) => (
            <ListRow
              key={sh.scope}
              title={sh.scope}
              value={`${sh.index} · ${sh.visibleOwnerIds.length} ${visWord}`}
            />
          ))}
          <ListRow
            title={t("evoluSyncedOwners")}
            value={s.evoluSyncOwnerIds.length}
            testID="evoluSyncedOwners"
          />
        </Section>
        <Section grouped title={t("evoluRowCounts")}>
          <ListRow
            title={t("evoluData")}
            value={dataVal}
            testID="evoluData"
            onPress={() => push({ kind: "evoluCurrentData" })}
          />
          <ListRow
            title={t("evoluHistory")}
            value={histVal}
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
          onPress={s.requestClearDatabase}
          disabled={clrDis}
          loading={s.evoluWipeStorageIsBusy}
          variant={s.clearDatabaseArmed ? "danger" : "secondary"}
        >
          {t("evoluClearDatabase")}
        </Button>
      </Stack>
    </S.AppScreen>
  );
}

export function EvoluServerScreen() {
  const urls = useAtomValue(evoluServersAtom).configuredUrls;
  const { replace } = S.useNavigate();
  return S.useEndpointDetail(
    "evoluServer",
    { kind: "evoluServers" },
    urls,
    (url) => (
      <EvoluServerBody
        url={url}
        onRemoved={() => replace({ kind: "evoluServers" })}
      />
    ),
  );
}

function EvoluServerBody({
  url,
  onRemoved,
}: {
  url: string;
  onRemoved: () => void;
}) {
  const { t } = S.useTranslation();
  const s = ES.useEvoluSettings();
  const setStatus = useSetStatus();
  const arm = useArmedAction(() => setStatus(t("deleteArmedHint")));
  const st = statusOf(s, url);
  const lbl = t(st.labelKey);
  const offLbl = t("evoluServerOfflineLabel");
  const remove = () => {
    s.setEvoluServerOffline(url, false);
    s.saveEvoluServerUrls(
      s.evoluServerUrls.filter((u) => u.toLowerCase() !== url.toLowerCase()),
    );
    onRemoved();
  };
  const offSw = S.sw(offLbl, s.isEvoluServerOffline(url), (v) =>
    s.setEvoluServerOffline(url, v),
  );
  const act = s.isEvoluServerRecommended(url) ? (
    <Text variant="label" color="$colorMuted">
      {t("relayRecommendedNote")}
    </Text>
  ) : (
    <Button
      testID="evolu-server-remove"
      onPress={() => arm.confirm(remove)}
      variant={arm.armed ? "danger" : "secondary"}
    >
      {t("evoluServerRemove")}
    </Button>
  );
  return (
    <Stack gap="$lg">
      <EvoluNotices />
      <ListRow title={url} trailing={S.dot(st.tone, lbl)} />
      <ListRow
        title={t("evoluSyncLabel")}
        value={lbl}
        testID="evoluSyncLabel"
      />
      <ListRow
        title={offLbl}
        testID="evoluServerOfflineLabel"
        trailing={offSw}
      />
      {act}
    </Stack>
  );
}

export function EvoluServerNewScreen() {
  const { t } = S.useTranslation();
  const toast = S.usePushToast();
  const { replace } = S.useNavigate();
  const s = ES.useEvoluSettings();
  const add = () => {
    const url = normalizeEvoluRelayUrl(s.newEvoluServerUrl);
    if (!url) return toast(t("evoluAddServerInvalid"));
    if (s.evoluServerUrls.some((u) => u.toLowerCase() === url.toLowerCase()))
      toast(t("evoluAddServerAlready"));
    else {
      s.saveEvoluServerUrls([...s.evoluServerUrls, url]);
      s.setNewEvoluServerUrl("");
      s.setStatus(t("evoluAddServerSaved"));
    }
    replace({ kind: "evoluServers" });
  };
  return S.endpointNew(
    "evoluServerNew",
    "evoluServerUrl",
    t("evoluAddServerLabel"),
    s.newEvoluServerUrl,
    s.setNewEvoluServerUrl,
    Boolean(normalizeEvoluRelayUrl(s.newEvoluServerUrl)),
    t("evoluAddServerButton"),
    "evolu-server",
    add,
  );
}

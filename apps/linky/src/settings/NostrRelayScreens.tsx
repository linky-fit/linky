import * as Health from "@linky-fit/linky-core/react/settings/useRelayHealth";
import * as Relays from "@linky-fit/linky-core/state/messages/relays";
import { connectionStatus } from "@linky-fit/linky-core/utils/connectionStatus";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { useMemo } from "react";
import * as S from "./shared";

const { Button, EmptyState, ListRow, Notice, Pill, Stack, Text } = S.UI;
const { useAtom, useAtomValue } = S.LReact;

const useIsRec = () => {
  const { config } = useAtomValue(S.platformAtom);
  const rec = useAtomValue(Relays.recommendedRelaysAtom);
  const nr = useMemo(
    () => makeNostrRelays(config.nostrRelays),
    [config.nostrRelays],
  );
  return (url: string) => nr.isRecommendedNostrRelay(url, rec);
};

export function NostrRelaysScreen() {
  const { t } = S.useTranslation();
  const { push } = S.useNavigate();
  const urls = useAtomValue(Relays.nostrRelayUrlsAtom);
  const health = Health.useRelayHealth();
  const isRec = useIsRec();
  const add = S.addBtn(t("addRelay"), "nostr-relay-add", () =>
    push({ kind: "nostrRelayNew" }),
  );
  return (
    <S.AppScreen route={{ kind: "nostrRelays" }} trailing={add}>
      {urls.length === 0 ? (
        <EmptyState title={t("nostrRelaysEmpty")} />
      ) : (
        <Stack gap="$none" testID="nostr-relay-list">
          {urls.map((url) => {
            const r = health.get(url);
            const st = connectionStatus[Health.relayDotState(r)];
            const det = r?.state === "unreachable" ? r.detail : null;
            const lbl = isRec(url) ? t("relayRecommended") : null;
            const desc =
              lbl || det ? (
                <Stack gap="$xxs">
                  {lbl ? <Pill size="sm" label={lbl} /> : null}
                  {det ? (
                    <Text variant="caption" color="$colorMuted">
                      {det}
                    </Text>
                  ) : null}
                </Stack>
              ) : undefined;
            const go = () => push({ kind: "nostrRelay", id: url });
            return (
              <ListRow
                key={url}
                title={url}
                testID="open-nostrRelay"
                description={desc}
                trailing={S.dot(st.tone, t(st.labelKey))}
                onPress={go}
              />
            );
          })}
        </Stack>
      )}
    </S.AppScreen>
  );
}

export function NostrRelayScreen() {
  const urls = useAtomValue(Relays.nostrRelayUrlsAtom);
  return S.useEndpointDetail(
    "nostrRelay",
    { kind: "nostrRelays" },
    urls,
    (url) => <NostrRelayBody url={url} />,
  );
}

function NostrRelayBody({ url }: { url: string }) {
  const { lang, t } = S.useTranslation();
  const h = Health.useRelayHealth().get(url);
  const isRec = useIsRec();
  const cmds = useAtomValue(Relays.relayCommandsAtom);
  const pendingDel = useAtomValue(Relays.pendingRelayDeleteUrlAtom);
  const st = connectionStatus[Health.relayDotState(h)];
  const lbl = t(st.labelKey);
  const last = h?.lastPublish ?? null;
  const lastVal = last
    ? `${t(last.accepted ? "relayPublishAccepted" : "relayPublishRejected")} · ${formatTimeAgo(last.at, lang)}`
    : "";
  const del = () => cmds?.read().requestDeleteSelectedRelay();
  const act = isRec(url) ? (
    <Text variant="label" color="$colorMuted">
      {t("relayRecommendedNote")}
    </Text>
  ) : (
    <Button
      testID="nostr-relay-delete"
      variant={pendingDel === url ? "danger" : "secondary"}
      onPress={del}
    >
      {t("delete")}
    </Button>
  );
  return (
    <Stack gap="$lg">
      <ListRow title={url} trailing={S.dot(st.tone, lbl)} />
      <ListRow
        title={t("relayStatusLabel")}
        value={lbl}
        testID="relayStatusLabel"
      />
      {h?.state === "unreachable" && h.detail ? (
        <Notice tone="danger" title={h.detail} />
      ) : null}
      {last ? (
        <ListRow
          title={t("relayLastPublish")}
          value={lastVal}
          testID="relayLastPublish"
        />
      ) : null}
      {act}
    </Stack>
  );
}

export function NostrRelayNewScreen() {
  const { t } = S.useTranslation();
  const { config } = useAtomValue(S.platformAtom);
  const [url, setUrl] = useAtom(Relays.newRelayUrlAtom);
  const cmds = useAtomValue(Relays.relayCommandsAtom);
  const ok = useMemo(
    () => makeNostrRelays(config.nostrRelays).isRelayUrl(url.trim()),
    [config.nostrRelays, url],
  );
  return S.endpointNew(
    "nostrRelayNew",
    "relayUrl",
    t("relayUrl"),
    url,
    setUrl,
    ok,
    t("saveChanges"),
    "nostr-relay",
    () => cmds?.read().saveNewRelay(),
  );
}

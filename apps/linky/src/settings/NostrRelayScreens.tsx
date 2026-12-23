import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import {
  relayDotState,
  useRelayHealth,
} from "@linky-fit/linky-core/react/settings/useRelayHealth";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  newRelayUrlAtom,
  nostrRelayUrlsAtom,
  recommendedRelaysAtom,
  relayCommandsAtom,
} from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { connectionStatus } from "@linky-fit/linky-core/utils/connectionStatus";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  Button,
  EmptyState,
  Form,
  IconButton,
  ListRow,
  LoadingState,
  Notice,
  Pill,
  Stack,
  StatusDot,
  SubmitButton,
  Text,
  TextField,
} from "@linky-fit/ui";
import { useCallback, useMemo } from "react";
import { Redirect } from "expo-router";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { useGoneAfterFound } from "./useGoneAfterFound";

/** Whether a relay is one linky.fit recommends, which every device keeps. */
const useIsRecommendedRelay = () => {
  const { config } = useAtomValue(platformAtom);
  const recommended = useAtomValue(recommendedRelaysAtom);
  const relays = useMemo(
    () => makeNostrRelays(config.nostrRelays),
    [config.nostrRelays],
  );
  return useCallback(
    (url: string) => relays.isRecommendedNostrRelay(url, recommended),
    [recommended, relays],
  );
};

/** The identity's Nostr relays, each with what its traffic says of it. */
export function NostrRelaysScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const health = useRelayHealth();
  const isRecommended = useIsRecommendedRelay();
  return (
    <AppScreen
      route={{ kind: "nostrRelays" }}
      trailing={
        <IconButton
          icon="Plus"
          size="sm"
          variant="ghost"
          accessibilityLabel={t("addRelay")}
          testID="nostr-relay-add"
          onPress={() => push({ kind: "nostrRelayNew" })}
        />
      }
    >
      {relayUrls.length === 0 ? (
        <EmptyState title={t("nostrRelaysEmpty")} />
      ) : (
        <Stack gap="$none" testID="nostr-relay-list">
          {relayUrls.map((url) => {
            const relay = health.get(url);
            const state = relayDotState(relay);
            const detail = relay?.state === "unreachable" ? relay.detail : null;
            const label = isRecommended(url) ? t("relayRecommended") : null;
            return (
              <ListRow
                key={url}
                title={url}
                testID="open-nostrRelay"
                description={
                  label || detail ? (
                    <Stack gap="$xxs">
                      {label ? <Pill size="sm" label={label} /> : null}
                      {detail ? (
                        <Text variant="caption" color="$colorMuted">
                          {detail}
                        </Text>
                      ) : null}
                    </Stack>
                  ) : undefined
                }
                trailing={
                  <StatusDot
                    tone={connectionStatus[state].tone}
                    accessibilityLabel={t(connectionStatus[state].labelKey)}
                  />
                }
                onPress={() => push({ kind: "nostrRelay", id: url })}
              />
            );
          })}
        </Stack>
      )}
    </AppScreen>
  );
}

const urlOf = (url: string) => url;

/** One relay: its state, its last publish, and removing it unless linky.fit recommends it. */
export function NostrRelayScreen() {
  const { t } = useTranslation();
  const route = useRoute("nostrRelay");
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const relay = useRouteItem("nostrRelay", "id", relayUrls, urlOf);
  const removed = useGoneAfterFound(relay);
  if (removed) return null;
  if (route === null || relay._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "nostrRelays" })}
      />
    );
  return (
    <AppScreen route={route}>
      {relay._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <NostrRelayBody url={relay.value} />
      )}
    </AppScreen>
  );
}

function NostrRelayBody({ url }: { readonly url: string }) {
  const { lang, t } = useTranslation();
  const health = useRelayHealth().get(url);
  const isRecommended = useIsRecommendedRelay();
  const commands = useAtomValue(relayCommandsAtom);
  const deleteAction = useArmedAction(t("deleteArmedHint"));
  const state = relayDotState(health);
  const stateLabel = t(connectionStatus[state].labelKey);
  const lastPublish = health?.lastPublish ?? null;
  return (
    <Stack gap="$lg">
      <ListRow
        title={url}
        trailing={
          <StatusDot
            tone={connectionStatus[state].tone}
            accessibilityLabel={stateLabel}
          />
        }
      />
      <ListRow
        title={t("relayStatusLabel")}
        value={stateLabel}
        testID="relayStatusLabel"
      />
      {health?.state === "unreachable" && health.detail ? (
        <Notice tone="danger" title={health.detail} />
      ) : null}
      {lastPublish ? (
        <ListRow
          title={t("relayLastPublish")}
          value={`${
            lastPublish.accepted
              ? t("relayPublishAccepted")
              : t("relayPublishRejected")
          } · ${formatTimeAgo(lastPublish.at, lang)}`}
          testID="relayLastPublish"
        />
      ) : null}
      {isRecommended(url) ? (
        <Text variant="label" color="$colorMuted">
          {t("relayRecommendedNote")}
        </Text>
      ) : (
        <Button
          testID="nostr-relay-delete"
          variant={deleteAction.armed ? "danger" : "secondary"}
          onPress={() =>
            deleteAction.confirm(() => commands?.read().deleteSelectedRelay())
          }
        >
          {t("delete")}
        </Button>
      )}
    </Stack>
  );
}

/** Adds a relay to the identity's lists, which it publishes. */
export function NostrRelayNewScreen() {
  const { t } = useTranslation();
  const { config } = useAtomValue(platformAtom);
  const [newRelayUrl, setNewRelayUrl] = useAtom(newRelayUrlAtom);
  const commands = useAtomValue(relayCommandsAtom);
  const canSave = useMemo(
    () => makeNostrRelays(config.nostrRelays).isRelayUrl(newRelayUrl.trim()),
    [config.nostrRelays, newRelayUrl],
  );
  return (
    <AppScreen route={{ kind: "nostrRelayNew" }}>
      <Form onSubmit={() => commands?.read().saveNewRelay()}>
        <TextField
          label={t("relayUrl")}
          id="relayUrl"
          testID="nostr-relay-url"
          value={newRelayUrl}
          onChangeText={setNewRelayUrl}
          placeholder="wss://..."
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <SubmitButton disabled={!canSave} testID="nostr-relay-save">
          {t("saveChanges")}
        </SubmitButton>
      </Form>
    </AppScreen>
  );
}

import { keepNewest, linkyScopes, messageScopes } from "@linky-fit/linksync";
import { forgetChatShards } from "@linky-fit/linky-core/react/settings/evolu";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import {
  useLinkyStore,
  useShardSummaries,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, ListRow, Notice, Section, Stack, Text } from "@linky-fit/ui";
import { useState } from "react";
import { AppScreen } from "../navigation/AppScreen";

/** How many message shards the device keeps, and forgetting the older ones it still holds. */
export function ChatStorageScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const summaries = useShardSummaries();
  const store = useLinkyStore();
  const messages = summaries.find((shard) => shard.scope === "messages");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const forgetAction = useArmedAction(() =>
    pushToast(t("sensitiveActionArmedHint")),
  );
  const keep = keepNewest(linkyScopes.messages);
  const forgettable = summaries.some(
    (shard) =>
      messageScopes.some((scope) => scope === shard.scope) &&
      shard.visibleOwnerIds.length > keepNewest(linkyScopes[shard.scope]),
  );
  const forget = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await forgetChatShards(store);
      pushToast(t("chatStorageForgotten"));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const value = (text: string | number) => (
    <Text variant="label" color="$colorMuted">
      {text}
    </Text>
  );
  return (
    <AppScreen route={{ kind: "chatStorage" }}>
      <Stack gap="$lg">
        <Text color="$colorSubtle">
          {t("chatStoragePolicy").replace("{count}", String(keep))}
        </Text>
        <Section grouped>
          <ListRow
            testID="chat-storage-total"
            title={t("chatStorageTotal")}
            trailing={value(messages ? messages.index + 1 : t("unknown"))}
          />
          <ListRow
            testID="chat-storage-subscribed"
            title={t("chatStorageSubscribed")}
            trailing={value(
              messages ? messages.visibleOwnerIds.length : t("unknown"),
            )}
          />
        </Section>
        <Text variant="caption" color="$colorMuted" paddingHorizontal="$md">
          {t("chatStorageForgetHint")}
        </Text>
        <Button
          testID="chat-storage-forget"
          variant={forgetAction.armed ? "danger" : "secondary"}
          loading={busy}
          disabled={!forgettable}
          onPress={() => forgetAction.confirm(() => void forget())}
        >
          {t("chatStorageForget")}
        </Button>
        {failed ? (
          <Notice tone="danger" title={t("chatStorageFailed")} />
        ) : null}
      </Stack>
    </AppScreen>
  );
}

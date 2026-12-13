import { keepNewest, linkyScopes, messageScopes } from "@linky-fit/linksync";
import { forgetChatShards } from "@linky-fit/linky-core/react/settings/evolu";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import * as Sync from "@linky-fit/linky-core/react/useLinksync";
import { useState } from "react";
import * as S from "./shared";

const { Button, ListRow, Notice, Section, Stack, Text } = S.UI;

export function ChatStorageScreen() {
  const { t } = S.useTranslation();
  const toast = S.usePushToast();
  const summaries = Sync.useShardSummaries();
  const store = Sync.useLinkyStore();
  const msg = summaries.find((s) => s.scope === "messages");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const arm = useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const canForget = summaries.some(
    (s) =>
      messageScopes.some((sc) => sc === s.scope) &&
      s.visibleOwnerIds.length > keepNewest(linkyScopes[s.scope]),
  );
  const forget = () => {
    setBusy(true);
    setFailed(false);
    void forgetChatShards(store)
      .then(
        () => toast(t("chatStorageForgotten")),
        () => setFailed(true),
      )
      .finally(() => setBusy(false));
  };
  const val = (v: string | number) => (
    <Text variant="label" color="$colorMuted">
      {v}
    </Text>
  );
  const keep = String(keepNewest(linkyScopes.messages));
  const totalV = val(msg ? msg.index + 1 : t("unknown"));
  const subV = val(msg ? msg.visibleOwnerIds.length : t("unknown"));
  return (
    <S.AppScreen route={{ kind: "chatStorage" }}>
      <Stack gap="$lg">
        <Text color="$colorSubtle">
          {t("chatStoragePolicy").replace("{count}", keep)}
        </Text>
        <Section grouped>
          <ListRow
            testID="chat-storage-total"
            title={t("chatStorageTotal")}
            trailing={totalV}
          />
          <ListRow
            testID="chat-storage-subscribed"
            title={t("chatStorageSubscribed")}
            trailing={subV}
          />
        </Section>
        <Text variant="caption" color="$colorMuted" paddingHorizontal="$md">
          {t("chatStorageForgetHint")}
        </Text>
        <Button
          testID="chat-storage-forget"
          variant={arm.armed ? "danger" : "secondary"}
          loading={busy}
          disabled={!canForget}
          onPress={() => arm.confirm(forget)}
        >
          {t("chatStorageForget")}
        </Button>
        {failed ? (
          <Notice tone="danger" title={t("chatStorageFailed")} />
        ) : null}
      </Stack>
    </S.AppScreen>
  );
}

import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, EmptyState, Screen } from "@linky-fit/ui";
import { Redirect, router } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { inboundLinks } from "../links/pendingLinks";

/**
 * A path no screen has, where the user can open the app's home. A link that
 * came along in the fragment waits in the inbound links, so the page opens
 * home at once, where the signed-in shell takes it as on any other path.
 */
export function NotFound() {
  const { t } = useTranslation();
  const linkWaiting = useSyncExternalStore(
    inboundLinks.subscribe,
    inboundLinks.waiting,
  );
  useEffect(() => {
    // The path stays out: an unknown one may carry anything.
    reportAppLog({
      tag: "navigation.unknownPath",
      summary: "A path no screen has was opened",
      payload: { linkWaiting },
    });
  }, [linkWaiting]);

  if (linkWaiting) return <Redirect href="/" />;
  return (
    <Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <EmptyState
        icon="Compass"
        title={t("pageNotFoundTitle")}
        description={t("pageNotFoundBody")}
      />
      <Button onPress={() => router.replace("/")}>
        {t("pageNotFoundOpenApp")}
      </Button>
    </Screen>
  );
}

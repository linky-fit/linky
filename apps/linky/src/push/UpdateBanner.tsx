import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Notice, Stack } from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  applyPwaUpdate,
  subscribePwaNeedRefresh,
} from "../platform/pwaUpdate.web";

/** The Vite app's update prompt: a new build's worker waits until the user takes it. */
export function UpdateBanner() {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const [needRefresh, setNeedRefresh] = useState(false);
  useEffect(() => subscribePwaNeedRefresh(setNeedRefresh), []);

  if (!needRefresh) return null;
  return (
    <Stack flexShrink={0} gap="$none" paddingTop={top}>
      <Notice
        solid
        title={t("pwaUpdateAvailable")}
        icon="RefreshCcw"
        action={{
          label: t("pwaUpdateButton"),
          onPress: () => void applyPwaUpdate(),
        }}
      />
    </Stack>
  );
}

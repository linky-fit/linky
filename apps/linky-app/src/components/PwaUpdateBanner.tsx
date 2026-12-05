import { Notice } from "@linky-fit/ui";
import React from "react";
import {
  applyPwaUpdate,
  subscribePwaNeedRefresh,
} from "@linky-fit/linky/platform/pwaUpdate.web";
import type { Translate } from "@linky-fit/linky-core/i18n/index";

interface PwaUpdateBannerProps {
  t: Translate;
}

export const PwaUpdateBanner: React.FC<PwaUpdateBannerProps> = ({ t }) => {
  const [needRefresh, setNeedRefresh] = React.useState(false);

  React.useEffect(() => subscribePwaNeedRefresh(setNeedRefresh), []);

  if (!needRefresh) return null;

  return (
    <Notice
      solid
      title={t("pwaUpdateAvailable")}
      icon="RefreshCcw"
      action={{
        label: t("pwaUpdateButton"),
        onPress: () => void applyPwaUpdate(),
      }}
    />
  );
};

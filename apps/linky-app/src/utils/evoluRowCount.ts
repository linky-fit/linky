import type { Translate } from "@linky-fit/linky-core/i18n/index";

export const formatEvoluRowCount = (t: Translate, rows: number | null) =>
  rows === null
    ? t("unknown")
    : t("evoluRowCount").replace("{count}", String(rows));

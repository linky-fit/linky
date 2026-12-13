import { useTranslation } from "@linky-fit/linky-core/react/misc";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import * as UI from "@linky-fit/ui";
import { Linking } from "react-native";
import { useCopyText } from "./helpers";
const DRAFTS: ReadonlyArray<readonly [UI.IconName, I18nKey, string]> = [
  ["MessageCircle", "shareViaWhatsApp", "https://wa.me/?text="],
  ["MessageCircleMore", "shareViaSms", "sms:?body="],
  ["Send", "shareViaEmail", "mailto:?body="],
];
export function ShareOptionsSheet(p: {
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const copyText = useCopyText();
  const body = encodeURIComponent(p.text);
  const act = (fn: () => void) => () => {
    fn();
    p.onClose();
  };
  const rows: ReadonlyArray<readonly [UI.IconName, I18nKey, () => void]> = [
    ...DRAFTS.map(
      ([ic, k, pfx]) =>
        [
          ic,
          k,
          act(() => void Linking.openURL(`${pfx}${body}`).catch(() => {})),
        ] as const,
    ),
    ["Copy", "copy", act(() => void copyText(p.text))],
  ];
  return (
    <UI.Sheet
      open
      onOpenChange={(o) => !o && p.onClose()}
      title={t("shareOptionsTitle")}
    >
      <UI.Text color="$colorMuted">{t("shareOptionsBody")}</UI.Text>
      <UI.TextField
        multiline
        label={t("shareOptionsPreviewLabel")}
        hideLabel
        readOnly
        value={p.text}
      />
      {rows.map(([icon, k, onPress]) => (
        <UI.ListRow
          key={k}
          testID="share-option"
          icon={icon}
          title={t(k)}
          chevron={false}
          onPress={onPress}
        />
      ))}
    </UI.Sheet>
  );
}

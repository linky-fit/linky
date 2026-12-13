import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ListRow, Sheet, Text, TextField, type IconName } from "@linky-fit/ui";
import { Linking } from "react-native";
import { useCopyText } from "./clipboard";

export function ShareOptionsSheet({
  text,
  onClose,
}: {
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const copyText = useCopyText();
  const body = encodeURIComponent(text);
  const openDraft = (url: string) => () => {
    void Linking.openURL(url).catch(() => {});
    onClose();
  };
  const actions: ReadonlyArray<{
    readonly icon: IconName;
    readonly label: string;
    readonly onPress: () => void;
  }> = [
    {
      icon: "MessageCircle",
      label: t("shareViaWhatsApp"),
      onPress: openDraft(`https://wa.me/?text=${body}`),
    },
    {
      icon: "MessageCircleMore",
      label: t("shareViaSms"),
      onPress: openDraft(`sms:?body=${body}`),
    },
    {
      icon: "Send",
      label: t("shareViaEmail"),
      onPress: openDraft(`mailto:?body=${body}`),
    },
    {
      icon: "Copy",
      label: t("copy"),
      onPress: () => {
        void copyText(text);
        onClose();
      },
    },
  ];
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={t("shareOptionsTitle")}
    >
      <Text color="$colorMuted">{t("shareOptionsBody")}</Text>
      <TextField
        multiline
        label={t("shareOptionsPreviewLabel")}
        hideLabel
        readOnly
        value={text}
      />
      {actions.map((a) => (
        <ListRow
          key={a.label}
          testID="share-option"
          icon={a.icon}
          title={a.label}
          chevron={false}
          onPress={a.onPress}
        />
      ))}
    </Sheet>
  );
}

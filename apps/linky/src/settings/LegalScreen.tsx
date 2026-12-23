import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ListRow, Section } from "@linky-fit/ui";
import { Linking } from "react-native";
import { AppScreen } from "../navigation/AppScreen";

const DOCUMENTS = [
  {
    label: "privacyPolicy",
    url: "https://linky.fit/privacy.html",
    tag: "settings.privacyPolicy",
    summary: "Requested the privacy policy",
  },
  {
    label: "settingsTermsOfService",
    url: "https://linky.fit/terms",
    tag: "settings.termsOfService",
    summary: "Requested the terms of service",
  },
  {
    label: "settingsChildSafety",
    url: "https://linky.fit/child-safety",
    tag: "settings.childSafety",
    summary: "Requested the child safety policy",
  },
] as const;

export function LegalScreen() {
  const { t } = useTranslation();
  return (
    <AppScreen route={{ kind: "settingsLegal" }}>
      <Section grouped>
        {DOCUMENTS.map(({ label, url, tag, summary }) => (
          <ListRow
            key={label}
            icon="FileText"
            title={t(label)}
            accessibilityLabel={t(label)}
            wrapTitle
            onPress={() => {
              reportAppLog({ tag, summary, payload: {} });
              void Linking.openURL(url).catch(() => {});
            }}
          />
        ))}
      </Section>
    </AppScreen>
  );
}

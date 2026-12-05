import { ListRow, Section } from "@linky-fit/ui";
import React from "react";
import { useTranslation } from "../app/hooks/shell";
import { useSetLang } from "@linky-fit/linky-core/react/useTranslation";
import { LANGUAGES } from "@linky-fit/linky-core/i18n/languageLabels";

export function LanguagePage(): React.ReactElement {
  const { lang, t } = useTranslation();
  const setLang = useSetLang();

  return (
    <Section grouped>
      {LANGUAGES.map((language) => (
        <ListRow
          key={language.value}
          title={t(language.key)}
          selected={lang === language.value}
          onPress={() => setLang(language.value)}
          chevron={false}
        />
      ))}
    </Section>
  );
}

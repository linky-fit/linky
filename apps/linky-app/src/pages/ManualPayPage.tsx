import { Button, ContactRow, Section, Stack, TextField } from "@linky-fit/ui";
import React, { type FC } from "react";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useTranslation } from "../app/hooks/shell";
import { navigateTo } from "../hooks/useRouting";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { formatMiddleDots } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useScanCommands } from "../app/hooks/shell/scan";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  contactSearchFields,
  findExactContact,
  normalizeSearch,
  shouldTryLinkyAlias,
  type ManualPayContact,
} from "@linky-fit/linky-core/lib/manualPayTarget";

interface ManualPayPageProps {
  contacts: readonly ManualPayContact[];
  nostrPictureByNpub: Record<string, string | null>;
  onSubmitText: (text: string) => Promise<void>;
  t: Translate;
}

export const ManualPayPage: FC<ManualPayPageProps> = ({
  contacts,
  nostrPictureByNpub,
  onSubmitText,
  t,
}) => {
  const [value, setValue] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const query = value.trim();
  const normalizedQuery = normalizeSearch(query);
  const expandedAlias = shouldTryLinkyAlias(query)
    ? `${query}@linky.fit`
    : null;

  const suggestions = React.useMemo(() => {
    if (!normalizedQuery) return [];

    return contacts
      .filter((contact) =>
        contactSearchFields(contact).some((field) =>
          normalizeSearch(field).includes(normalizedQuery),
        ),
      )
      .slice(0, 5);
  }, [contacts, normalizedQuery]);

  const submit = async () => {
    if (!query || isSubmitting) return;

    const exactContact = findExactContact(contacts, query);
    if (exactContact) {
      navigateTo({ route: "contactPay", id: exactContact.id });
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmitText(expandedAlias ?? query);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Stack gap="$xl">
      <Stack gap="$md">
        <TextField
          id="manual-pay-input"
          label={t("manualPayLabel")}
          autoFocus
          inputMode="text"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("manualPayPlaceholder")}
          value={value}
          onChangeText={setValue}
          onSubmitEditing={() => void submit()}
          hint={
            expandedAlias
              ? t("manualPayLinkyAliasHint").replace("{address}", expandedAlias)
              : t("manualPayFormatsHint")
          }
        />
        <Button disabled={!query || isSubmitting} onPress={() => void submit()}>
          {t("manualPayContinue")}
        </Button>
      </Stack>

      {suggestions.length > 0 ? (
        <Section title={t("manualPaySuggestions")}>
          {suggestions.map((contact) => {
            const npub = normalizeNpubIdentifier(contact.npub ?? "");
            const pictureUrl = contactPictureUrl(npub, nostrPictureByNpub);
            const name = (contact.name ?? "").trim();
            const subtitle =
              (contact.lnAddress ?? "").trim() || (contact.npub ?? "").trim();

            return (
              <ContactRow
                key={contact.id}
                name={name || t("contact")}
                avatarUri={pictureUrl ?? undefined}
                preview={subtitle ? formatMiddleDots(subtitle, 34) : undefined}
                onPress={() =>
                  navigateTo({ route: "contactPay", id: contact.id })
                }
              />
            );
          })}
        </Section>
      ) : null}
    </Stack>
  );
};

export const ManualPayRoute: FC = () => {
  const { handleScannedText } = useScanCommands();
  const { t } = useTranslation();
  const contacts = useContacts();
  const nostrPictureByNpub = useNostrPictureByNpub();
  return (
    <ManualPayPage
      contacts={contacts}
      nostrPictureByNpub={nostrPictureByNpub}
      onSubmitText={handleScannedText}
      t={t}
    />
  );
};

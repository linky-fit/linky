import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  contactSearchFields,
  findExactContact,
  normalizeSearch,
  shouldTryLinkyAlias,
} from "@linky-fit/linky-core/lib/manualPayTarget";
import { onchainPayoutTarget } from "@linky-fit/linky-core/lib/onchainTransfers";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { formatMiddleDots } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Button,
  ContactRow,
  ListRow,
  Section,
  Stack,
  TextField,
} from "@linky-fit/ui";
import { useMemo, useState } from "react";
import { Keyboard } from "react-native";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { useSingleFlight } from "./useSingleFlight";

/** A typed invoice, lightning address, LNURL, bitcoin address or contact name, sent where the scanner would send it, and the way to an on-chain send. */
export function ManualPayScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const contacts = useContacts();
  const pictureByNpub = useNostrPictureByNpub();
  const scan = useAtomValue(scanCommandsAtom);
  const onchainShown = useOnchainTransfersShown();
  const setOnchainSendPrefill = useAtomSet(onchainSendPrefillAtom);
  const [value, setValue] = useState("");
  const query = value.trim();
  const normalizedQuery = normalizeSearch(query);
  const expandedAlias =
    shouldTryLinkyAlias(query) && onchainPayoutTarget(query) === null
      ? `${query}@linky.fit`
      : null;
  const suggestions = useMemo(
    () =>
      normalizedQuery
        ? contacts
            .filter((contact) =>
              contactSearchFields(contact).some((field) =>
                normalizeSearch(field).includes(normalizedQuery),
              ),
            )
            .slice(0, 5)
        : [],
    [contacts, normalizedQuery],
  );
  const submit = useSingleFlight(async () => {
    if (!query || scan === null) return;
    // A confirmation may open next, which the keyboard would cover.
    Keyboard.dismiss();
    const exact = findExactContact(contacts, query);
    if (exact) {
      push({ kind: "contactPay", id: exact.id });
      return;
    }
    await scan.read().handleScannedText(expandedAlias ?? query);
  });
  return (
    <AppScreen route={{ kind: "manualPay" }}>
      <Stack gap="$xl">
        <Stack gap="$md">
          <TextField
            testID="manual-pay-input"
            label={t("manualPayLabel")}
            autoFocus
            inputMode="text"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            placeholder={t("manualPayPlaceholder")}
            value={value}
            onChangeText={setValue}
            onSubmitEditing={() => void submit.run()}
            hint={
              expandedAlias
                ? t("manualPayLinkyAliasHint").replace(
                    "{address}",
                    expandedAlias,
                  )
                : t("manualPayFormatsHint")
            }
          />
          {/* The wallet's owner mounts once the account's stores are read. */}
          <Button
            disabled={!query || submit.busy || scan === null}
            loading={submit.busy || scan === null}
            testID="manual-pay-continue"
            onPress={() => void submit.run()}
          >
            {t("manualPayContinue")}
          </Button>
        </Stack>
        {onchainShown ? (
          <ListRow
            icon="Bitcoin"
            title={t("onchainSendTitle")}
            testID="manual-pay-onchain-send"
            onPress={() => {
              setOnchainSendPrefill(null);
              push({ kind: "onchainSend" });
            }}
          />
        ) : null}
        {suggestions.length > 0 ? (
          <Section title={t("manualPaySuggestions")}>
            {suggestions.map((contact) => {
              const npub = normalizeNpubIdentifier(contact.npub ?? "");
              const name = (contact.name ?? "").trim();
              const subtitle =
                (contact.lnAddress ?? "").trim() || (contact.npub ?? "").trim();
              return (
                <ContactRow
                  key={contact.id}
                  name={name || t("contact")}
                  avatarUri={
                    contactPictureUrl(npub, pictureByNpub) ?? undefined
                  }
                  preview={
                    subtitle ? formatMiddleDots(subtitle, 34) : undefined
                  }
                  onPress={() => push({ kind: "contactPay", id: contact.id })}
                />
              );
            })}
          </Section>
        ) : null}
      </Stack>
    </AppScreen>
  );
}

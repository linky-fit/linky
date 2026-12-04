import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { getContactQueryPrefill } from "@linky-fit/linky-core/lib/contactQueryPrefill";
import { useOpenContactCandidate } from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useContactEditor,
  useContactEditorParams,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useContactSearch } from "@linky-fit/linky-core/react/contacts/useContactSearch";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  IconButton,
  LoadingState,
  NearbyAvatar,
  NearbyRow,
  nearbyRowCapacity,
  Notice,
  Section,
  Stack,
  Text,
  TextField,
  useTourTarget,
  keepInputFocus,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { contactScanTargetAtom } from "../scan/contactScanTarget";
import { readClipboardText } from "./clipboard";
import { ContactFields } from "./ContactFields";
import { ContactSearchCandidateRow } from "./ContactSearchCandidateRow";
import { useContactsNavigate } from "./useContactsNavigate";

const ROUTE = { kind: "contactNew" } as const;

/** Suggested people shown until the row is measured. */
const DEFAULT_SUGGESTED_PEOPLE = 3;

/**
 * Adding a contact: a search by npub, NIP-05, lightning address or name with
 * new Linky users suggested, then the details form for a contact typed in by
 * hand. Back leaves the form for the search first.
 */
export function ContactNewScreen() {
  const { t } = useTranslation();
  const navigate = useContactsNavigate(ROUTE);
  const params = useContactEditorParams({
    screen: "contactNew",
    selectedContactId: null,
    navigate,
  });
  useContactEditorWatchers(params);
  const editor = useContactEditor(params);
  const { form, setForm, contactNewStep: step, setContactNewStep } = editor;
  const { groupNames } = useAtomValue(contactGroupsAtom);
  const openContactCandidate = useOpenContactCandidate(navigate);
  const search = useContactSearch({
    query: form.npub,
    searchNewContact: editor.searchNewContact,
    step,
    t,
  });
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const scan = useAtomValue(scanCommandsAtom);
  const scanTarget = useTourTarget("scan-contact-button");
  const setContactScanTarget = useAtomSet(contactScanTargetAtom);
  const { addNewContactFromIdentifier } = editor;
  useEffect(() => {
    setContactScanTarget({ add: addNewContactFromIdentifier });
    return () => setContactScanTarget(null);
  }, [addNewContactFromIdentifier, setContactScanTarget]);

  useEffect(() => {
    if (form.lnAddress.trim()) setContactNewStep("details");
  }, [form.lnAddress, setContactNewStep]);

  const pasteSearch = async () => {
    const queryText = (await readClipboardText()).trim();
    if (!queryText) return;
    setForm({ ...form, npub: queryText });
    search.searchPasted(queryText);
  };

  const createManualFromSearch = () => {
    const prefill = getContactQueryPrefill(search.searchQuery);
    setForm({
      groups: [],
      lnAddress: prefill.lnAddress,
      name: prefill.name,
      npub: "",
    });
    search.clearSearchFeedback();
    setContactNewStep("details");
  };

  const suggestions = editor.contactSuggestions.slice(
    0,
    rowWidth === null ? DEFAULT_SUGGESTED_PEOPLE : nearbyRowCapacity(rowWidth),
  );
  const isDetails = step === "details";

  return (
    <AppScreen
      route={ROUTE}
      onBack={isDetails ? () => setContactNewStep("search") : undefined}
      footer={
        isDetails ? (
          <Button
            icon="Save"
            onPress={() => void editor.handleSaveContact()}
            loading={editor.isSavingContact}
            testID="contact-save"
          >
            {t("saveContact")}
          </Button>
        ) : undefined
      }
    >
      {isDetails ? (
        <ContactFields form={form} groupNames={groupNames} setForm={setForm} />
      ) : (
        <Stack
          gap="$md"
          onLayout={({ nativeEvent }) => {
            if (nativeEvent.layout.width > 0)
              setRowWidth(nativeEvent.layout.width);
          }}
        >
          <Text color="$colorMuted">{t("contactNewIntro")}</Text>
          <Button
            icon="ScanLine"
            onPress={() => scan?.read().openScan()}
            disabled={scan === null || editor.isSavingContact}
            ref={scanTarget}
            testID="scan-contact-button"
          >
            {t("contactLoadQr")}
          </Button>
          <TextField
            label={t("contactSearchLabel")}
            value={form.npub}
            onChangeText={(npub) => {
              search.queryTyped();
              setForm({ ...form, npub });
            }}
            onSubmitEditing={() => void search.runSearch()}
            placeholder={t("contactSearchPlaceholder")}
            autoCapitalize="none"
            autoCorrect={false}
            enterKeyHint="search"
            testID="contact-search-input"
            trailing={
              <IconButton
                icon="ClipboardPaste"
                size="sm"
                fullTouchTarget
                onMouseDown={keepInputFocus}
                accessibilityLabel={t("paste")}
                onPress={() => void pasteSearch()}
              />
            }
          />
          {search.canCreateContactFromSearch ? (
            <Button
              variant="secondary"
              alignSelf="flex-start"
              onPress={createManualFromSearch}
              testID="contact-create-from-query"
            >
              {search.queryIsLightningAddress
                ? t("contactSaveLightningAddress")
                : t("contactSearchCreateFromQuery")}
            </Button>
          ) : null}
          {search.searchResults ? (
            <Stack gap="$xs">
              {search.searchResults.contacts.map((candidate) => (
                <ContactSearchCandidateRow
                  key={candidate.npub}
                  testID="contact-new-search-result"
                  candidate={candidate}
                  isSavingContact={editor.isSavingContact}
                  onAdd={(found) =>
                    void editor.addNewContactFromSearchResult(found)
                  }
                  onOpen={openContactCandidate}
                />
              ))}
            </Stack>
          ) : null}
          {search.searchError ? (
            <Notice tone="danger" title={search.searchError} />
          ) : null}
          {search.showSearchLoader ? (
            <LoadingState label={t("contactSearching")} />
          ) : null}
          {!search.searchQuery && suggestions.length > 0 ? (
            <Stack paddingTop="$xxl">
              <Section title={t("contactSuggestionsTitle")}>
                <NearbyRow accessibilityLabel={t("contactSuggestionsTitle")}>
                  {suggestions.map((suggestion) => {
                    const displayName =
                      (suggestion.name || suggestion.query || "").trim() ||
                      t("contact");
                    return (
                      <NearbyAvatar
                        key={suggestion.npub}
                        name={displayName}
                        imageUrl={suggestion.pictureUrl ?? undefined}
                        label={firstName(displayName)}
                        badge={{
                          label: t("contactSuggestionNew"),
                          tone: "neutral",
                        }}
                        onPress={() =>
                          void editor.addNewContactFromSearchResult({
                            ...suggestion,
                            isExactMatch: false,
                            nip05: "",
                            nip05Verified: false,
                            usesLinky: true,
                          })
                        }
                      />
                    );
                  })}
                </NearbyRow>
              </Section>
            </Stack>
          ) : null}
        </Stack>
      )}
    </AppScreen>
  );
}

import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { getContactQueryPrefill } from "@linky-fit/linky-core/lib/contactQueryPrefill";
import { useOpenContactCandidate } from "@linky-fit/linky-core/react/contacts/useContactActions";
import {
  useContactEditor,
  useContactEditorParams,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import { useContactSearch } from "@linky-fit/linky-core/react/contacts/useContactSearch";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Form,
  IconButton,
  LoadingState,
  NearbyAvatar,
  type NearbyBadge,
  NearbyRow,
  nearbyRowCapacity,
  Notice,
  Section,
  Stack,
  SubmitButton,
  Text,
  TextField,
  useTourTarget,
  keepInputFocus,
} from "@linky-fit/ui";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { BeaconOffer } from "../beacon/BeaconSwitch";
import {
  useBeaconSupport,
  useIdentityScan,
  useNearbyIdentities,
} from "../beacon/useBeacon";
import { AppScreen } from "../navigation/AppScreen";
import { contactScanTargetAtom } from "../scan/contactScanTarget";
import { readClipboardText } from "./clipboard";
import { ContactFields } from "./ContactFields";
import { ContactSearchCandidateRow } from "./ContactSearchCandidateRow";
import { NostrContacts } from "./NostrContacts";
import { NewGroupButton } from "./NewGroupButton";
import { useContactsNavigate } from "./useContactsNavigate";
import { useNearbyCandidates } from "./useNearbyCandidates";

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
      groupInput: "",
      groups: [],
      lnAddress: prefill.lnAddress,
      name: prefill.name,
      npub: "",
    });
    search.clearSearchFeedback();
    setContactNewStep("details");
  };

  const beaconSupported = useBeaconSupport();
  useIdentityScan();
  const nearbyCandidates = useNearbyCandidates(
    useNearbyIdentities(),
    editor.searchNewContact,
  );
  // Nearby people first, then new Linky users, each npub once, as many as fit beside each other.
  const suggestedPeople = useMemo(() => {
    const seen = new Set<string>();
    const people: {
      badge: NearbyBadge;
      candidate: ContactSearchCandidate;
    }[] = [];
    const add = (candidate: ContactSearchCandidate, badge: NearbyBadge) => {
      if (seen.has(candidate.npub)) return;
      seen.add(candidate.npub);
      people.push({ badge, candidate });
    };
    for (const candidate of nearbyCandidates)
      add(candidate, { label: t("nearby"), tone: "accent" });
    for (const suggestion of editor.contactSuggestions)
      add(
        // Suggestions are people who just used Linky.
        {
          ...suggestion,
          isExactMatch: false,
          nip05: "",
          nip05Verified: false,
          usesLinky: true,
        },
        { label: t("contactSuggestionNew"), tone: "neutral" },
      );
    return people.slice(
      0,
      rowWidth === null
        ? DEFAULT_SUGGESTED_PEOPLE
        : nearbyRowCapacity(rowWidth),
    );
  }, [editor.contactSuggestions, nearbyCandidates, rowWidth, t]);
  const isDetails = step === "details";

  return (
    <Form
      flex={1}
      gap="$none"
      onSubmit={() => {
        // The search step has its own Enter.
        if (isDetails) void editor.handleSaveContact();
      }}
    >
      <AppScreen
        route={ROUTE}
        onBack={isDetails ? () => setContactNewStep("search") : undefined}
        trailing={isDetails ? undefined : <NewGroupButton />}
        footer={
          isDetails ? (
            <SubmitButton
              icon="Save"
              loading={editor.isSavingContact}
              testID="contact-save"
            >
              {t("saveContact")}
            </SubmitButton>
          ) : undefined
        }
      >
        {isDetails ? (
          <ContactFields
            form={form}
            groupNames={groupNames}
            setForm={setForm}
          />
        ) : (
          <View
            onLayout={({ nativeEvent }) => {
              if (nativeEvent.layout.width > 0)
                setRowWidth(nativeEvent.layout.width);
            }}
          >
            <Stack gap="$md">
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
              {!search.searchQuery ? (
                <NostrContacts
                  key={params.currentNpub}
                  contacts={params.contacts}
                  onPick={(npub) => {
                    setForm({ ...form, npub });
                    search.searchPasted(npub);
                  }}
                />
              ) : null}
              {beaconSupported ? <BeaconOffer /> : null}
              {!search.searchQuery && suggestedPeople.length > 0 ? (
                <Stack paddingTop="$xxl">
                  <Section title={t("contactSuggestionsTitle")}>
                    <NearbyRow
                      accessibilityLabel={t("contactSuggestionsTitle")}
                    >
                      {suggestedPeople.map(({ badge, candidate }) => {
                        const displayName =
                          (candidate.name || candidate.query || "").trim() ||
                          t("contact");
                        return (
                          <NearbyAvatar
                            key={candidate.npub}
                            name={displayName}
                            imageUrl={candidate.pictureUrl ?? undefined}
                            label={firstName(displayName)}
                            badge={badge}
                            onPress={() =>
                              void editor.addNewContactFromSearchResult(
                                candidate,
                              )
                            }
                          />
                        );
                      })}
                    </NearbyRow>
                  </Section>
                </Stack>
              ) : null}
            </Stack>
          </View>
        )}
      </AppScreen>
    </Form>
  );
}

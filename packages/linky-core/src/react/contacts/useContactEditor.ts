import { decodeNpub } from "@linky-fit/linkstr";
import {
  encodeNpub,
  type ProfileMetadata,
  type ProfileSearchHit,
} from "@linky-fit/linkstr";
import { isLightningAddress } from "@linky-fit/linkshu";
import {
  useAtom,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import {
  createId,
  type ContactInsert,
  type ContactPatch,
  type ContactsRepository,
} from "@linky-fit/linksync";
import { Exit } from "effect";
import React from "react";
import { ContactId } from "../../lib/evoluIds";
import { loadCachedProfile } from "../../lib/profileCache";
import {
  getContactFormGroups,
  getContactGroups,
  serializeContactGroups,
} from "../../utils/contactGroups";
import { isDeletedContact } from "../../utils/contactName";
import { getBestNostrName } from "../../utils/formatting";
import {
  DEFAULT_NIP05_DOMAIN,
  resolveNip05Input,
} from "../../utils/nostrNip05";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { normalizeContactSearchQuery } from "../../utils/profileShareUrl";
import {
  getContactPublicProfile,
  resolveContactProfile,
} from "../../lib/contactProfile";
import { parseDefaultLightningAddressNpub } from "../../lib/derivedProfile";
import {
  fitsContactText,
  MAX_CONTACT_TEXT_LENGTH,
  toContactText,
  toContactTextFields,
} from "../../lib/contactFields";
import { runContactWrite } from "../../lib/contactWrite";
import type { WriteOutcome } from "../../lib/storeWrite";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import {
  contactFormAtom,
  contactNewPrefillAtom,
  contactNewStepAtom,
  contactSuggestionsAtom,
  makeEmptyContactForm,
  recentlyAddedContactIdAtom,
  type ContactFormDraft,
} from "../../state/contacts/contactForm";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { currentNpubAtom } from "../../state/session/session";
import type { ContactFormState, ContactRowLike } from "../../types/appTypes";
import { useSetStatus, useTranslation } from "../shell";
import { platformAtom } from "../../state/platform";
import { makeNostrRelays } from "../../utils/nostrRelays";
import { useReadNavIntent, useSetNavIntent } from "../navIntents";
import { cacheNewestProfile } from "../useLinkstrProfileSync";
import { useContactsRepository } from "../useLinksync";
import { useContacts } from "./useDisplayContacts";
import type { ContactsNavigate } from "./contactsDestination";
import { useContactSuggestions } from "./useContactSuggestions";
import {
  useContactCandidates,
  type ContactSearchCandidate,
} from "./useContactCandidates";
import type { Translate } from "../../i18n/index";

const CONTACT_SEARCH_RESULT_LIMIT = 6;

export type ContactSearchResult =
  | { kind: "empty" }
  | { kind: "error"; identifier: string }
  | { kind: "found"; contacts: ContactSearchCandidate[] }
  | { kind: "not_found"; query: string };

type ContactRow = ContactRowLike;
type SelectedContactRow = ContactRowLike & { id: ContactId };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type ContactFieldsPatch = Mutable<ContactPatch> & { id: ContactId };

/** The contact form screen on display; `other` is any screen without the form. */
export type ContactEditorScreen = "contactNew" | "contactEdit" | "other";

interface UseContactEditorParams {
  contacts: readonly ContactRow[];
  contactsRepository: Pick<ContactsRepository, "insert" | "update">;
  currentNpub: string | null;
  /** Brings a deleted contact back; a duplicate of one is restored, not added twice. */
  restoreContact: (id: ContactId) => Promise<WriteOutcome>;
  screen: ContactEditorScreen;
  navigate: ContactsNavigate;
  selectedContactMetadata: ProfileMetadata | null | undefined;
  selectedContact: SelectedContactRow | null;
  setStatus: (status: string) => void;
  t: Translate;
}

/** The contact form's fields in `contactFormAtom`, with a setter per field. */
const useContactFormState = () => {
  const [draft, setDraft] = useAtom(contactFormAtom);
  const setters = React.useMemo(
    () => ({
      setContactEditInitial: (
        action: React.SetStateAction<ContactFormDraft["initial"]>,
      ) =>
        setDraft((current) => ({
          ...current,
          initial:
            typeof action === "function" ? action(current.initial) : action,
        })),
      setEditingId: (editingId: ContactFormDraft["editingId"]) =>
        setDraft((current) => ({ ...current, editingId })),
      setForm: (action: React.SetStateAction<ContactFormState>) =>
        setDraft((current) => ({
          ...current,
          form: typeof action === "function" ? action(current.form) : action,
        })),
      setIsSavingContact: (saving: boolean) =>
        setDraft((current) => ({ ...current, saving })),
    }),
    [setDraft],
  );
  return {
    contactEditInitial: draft.initial,
    editingId: draft.editingId,
    form: draft.form,
    isSavingContact: draft.saving,
    ...setters,
  };
};

/** The editor's inputs for the screen on display and the contact it is about. */
export const useContactEditorParams = ({
  screen,
  selectedContactId,
  navigate,
}: {
  readonly screen: ContactEditorScreen;
  readonly selectedContactId: string | null;
  readonly navigate: ContactsNavigate;
}): UseContactEditorParams => {
  const { kv } = useAtomValue(platformAtom);
  const contacts = useContacts();
  const contactsRepository = useContactsRepository();
  const currentNpub = useAtomValue(currentNpubAtom);
  const selectedContact = React.useMemo(
    () =>
      selectedContactId
        ? (contacts.find((contact) => contact.id === selectedContactId) ?? null)
        : null,
    [contacts, selectedContactId],
  );
  const metadataByNpub = useAtomValue(
    profileCacheAtom,
    (cache) => cache.metadataByNpub,
  );
  const selectedContactNpub = normalizeNpubIdentifier(
    selectedContact?.npub ?? "",
  );
  // Memoized for identity stability: the cache fallback would otherwise
  // produce a fresh object every render and retrigger effects downstream.
  const selectedContactMetadata = React.useMemo(() => {
    if (!selectedContactNpub) return undefined;
    if (
      Object.prototype.hasOwnProperty.call(metadataByNpub, selectedContactNpub)
    ) {
      return metadataByNpub[selectedContactNpub];
    }
    return loadCachedProfile(kv, selectedContactNpub)?.metadata ?? undefined;
  }, [kv, metadataByNpub, selectedContactNpub]);
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const { restoreContact } = useAtomSuspense(contactsCommandsAtom).value;
  return {
    contacts,
    contactsRepository,
    currentNpub,
    navigate,
    restoreContact,
    screen,
    selectedContact,
    selectedContactMetadata,
    setStatus,
    t,
  };
};

/**
 * Seeds the form when the new/edit contact screens open, opens a just-saved
 * contact once its row is read back, and fetches the new-contact
 * suggestions. Mounted once, in the composition.
 */
export const useContactEditorWatchers = ({
  contacts,
  currentNpub,
  navigate,
  screen,
  selectedContactMetadata,
  selectedContact,
}: UseContactEditorParams) => {
  const { setContactEditInitial, setEditingId, setForm } =
    useContactFormState();
  const [contactNewPrefill, setContactNewPrefill] = useAtom(
    contactNewPrefillAtom,
  );
  const setContactNewStep = useAtomSet(contactNewStepAtom);
  const previousScreenRef = React.useRef<ContactEditorScreen | null>(null);
  const readSavedContactNpub = useReadNavIntent("openSavedContactNpub");
  const setSavedContactNpub = useSetNavIntent("openSavedContactNpub");

  const contactSuggestionKnownNpubsKey = Array.from(
    new Set(
      [
        ...contacts
          .filter((contact) => !isDeletedContact(contact))
          .map((contact) => normalizeNpubIdentifier(contact.npub ?? "")),
        normalizeNpubIdentifier(currentNpub ?? ""),
      ].filter((npub): npub is string => Boolean(npub)),
    ),
  )
    .sort()
    .join("\n");
  useContactSuggestions(
    screen === "contactNew",
    contactSuggestionKnownNpubsKey,
  );

  const seededEditContactIdRef = React.useRef<ContactId | null>(null);

  React.useEffect(() => {
    const previousScreen = previousScreenRef.current;
    previousScreenRef.current = screen;

    if (screen === "contactNew") {
      seededEditContactIdRef.current = null;
      setEditingId(null);
      setContactEditInitial(null);
      if (contactNewPrefill) {
        setForm({
          name: contactNewPrefill.suggestedName ?? "",
          npub: contactNewPrefill.npub ?? "",
          lnAddress: contactNewPrefill.lnAddress,
          groupInput: "",
          groups: [],
        });
        setContactNewPrefill(null);
      } else if (previousScreen !== "contactNew") {
        setForm(makeEmptyContactForm());
        setContactNewStep("search");
      }
      return;
    }

    if (screen !== "contactEdit") {
      seededEditContactIdRef.current = null;
      return;
    }

    if (!selectedContact) {
      seededEditContactIdRef.current = null;
      setEditingId(null);
      setContactEditInitial(null);
      setForm(makeEmptyContactForm());
      return;
    }

    // Seed once per edited contact; later row/profile updates must not wipe
    // what the user is typing.
    if (seededEditContactIdRef.current === selectedContact.id) return;
    seededEditContactIdRef.current = selectedContact.id;

    setEditingId(selectedContact.id);
    const resolvedProfile = resolveContactProfile(
      selectedContact,
      selectedContactMetadata,
    );
    setContactEditInitial({
      id: selectedContact.id,
      name: resolvedProfile.localName,
      npub: selectedContact.npub ?? "",
      lnAddress: resolvedProfile.localLnAddress,
      groups: getContactGroups(selectedContact),
    });
    setForm({
      name: resolvedProfile.localName,
      npub: selectedContact.npub ?? "",
      lnAddress: resolvedProfile.localLnAddress,
      groupInput: "",
      groups: getContactGroups(selectedContact),
    });
  }, [
    contactNewPrefill,
    screen,
    selectedContactMetadata,
    selectedContact,
    setContactEditInitial,
    setContactNewStep,
    setContactNewPrefill,
    setEditingId,
    setForm,
  ]);

  React.useEffect(() => {
    const targetNpub = readSavedContactNpub();
    if (!targetNpub) return;
    const normalizedTarget = normalizeNpubIdentifier(targetNpub);
    if (!normalizedTarget) return;
    const existing = contacts.find(
      (c) => normalizeNpubIdentifier(c.npub ?? "") === normalizedTarget,
    );
    if (!existing?.id) return;
    setSavedContactNpub(null);
    navigate({ kind: "contact", id: ContactId.orThrow(existing.id) });
  }, [contacts, navigate, readSavedContactNpub, setSavedContactNpub]);
};

/** The new/edit contact form and its actions; free of effects, so any screen may use it. */
export const useContactEditor = ({
  contacts,
  contactsRepository,
  currentNpub,
  navigate,
  restoreContact,
  screen,
  selectedContactMetadata,
  selectedContact,
  setStatus,
  t,
}: UseContactEditorParams) => {
  const { kv, config } = useAtomValue(platformAtom);
  const {
    contactEditInitial,
    editingId,
    form,
    isSavingContact,
    setContactEditInitial,
    setEditingId,
    setForm,
    setIsSavingContact,
  } = useContactFormState();
  const setRecentlyAddedContactId = useAtomSet(recentlyAddedContactIdAtom);
  const contactSuggestions = useAtomValue(contactSuggestionsAtom);
  const [contactNewStep, setContactNewStep] = useAtom(contactNewStepAtom);

  const { fetchPeerPreferences, searchProfiles: searchProfilesOneShot } =
    useLinkstrCommands();

  const clearContactForm = React.useCallback(() => {
    setForm(makeEmptyContactForm());
    setContactNewStep("search");
    setEditingId(null);
    setContactEditInitial(null);
  }, [setContactEditInitial, setContactNewStep, setEditingId, setForm]);

  // A duplicate of a deleted contact is restored, not added twice.
  const restoreDuplicate = React.useCallback(
    async (id: ContactId) => {
      setIsSavingContact(true);
      const result = await restoreContact(id);
      if (result.ok) {
        setRecentlyAddedContactId(id);
        setStatus(t("contactRestored"));
        clearContactForm();
        navigate({ kind: "contacts" });
      } else {
        setStatus(t("contactRestoreFailed"));
      }
      setIsSavingContact(false);
    },
    [
      clearContactForm,
      navigate,
      restoreContact,
      setIsSavingContact,
      setRecentlyAddedContactId,
      setStatus,
      t,
    ],
  );

  const updateContactFields = React.useCallback(
    ({ id, ...patch }: ContactFieldsPatch) =>
      runContactWrite("save", id, contactsRepository.update(id, patch)),
    [contactsRepository],
  );

  const selectedContactPublicProfile = React.useMemo(() => {
    const npub = normalizeNpubIdentifier(form.npub);
    if (!npub) return { lnAddress: "", name: "" };

    const selectedNpub = normalizeNpubIdentifier(selectedContact?.npub ?? "");
    if (selectedContact && selectedNpub === npub) {
      // The row backs the public value for non-overridden fields, so the
      // hint stays correct even when the profile cache is empty.
      const resolved = resolveContactProfile(
        selectedContact,
        selectedContactMetadata,
      );
      return { lnAddress: resolved.lnAddress, name: resolved.name };
    }

    return getContactPublicProfile(
      npub,
      loadCachedProfile(kv, npub)?.metadata ?? undefined,
    );
  }, [form.npub, kv, selectedContact, selectedContactMetadata]);

  const handleSaveContact = React.useCallback(async () => {
    if (isSavingContact) return; // Prevent double-click

    const name = form.name.trim();
    const lnAddressInput = form.lnAddress.trim();
    // A new contact's npub comes from the paid address and is not shown, so it follows the address as edited.
    const paidNpub = isLightningAddress(lnAddressInput)
      ? (parseDefaultLightningAddressNpub(lnAddressInput) ?? "")
      : "";
    const rawNpub = editingId || !form.npub ? form.npub.trim() : paidNpub;
    const groups = getContactFormGroups(form);
    const group = groups[0] ?? "";
    const groupNamesJson = serializeContactGroups(groups);

    if (!name && !rawNpub && !lnAddressInput) {
      setStatus(t("fillAtLeastOne"));
      return;
    }

    const tooLong = (
      [
        ["name", name],
        ["npub", rawNpub],
        ["lightningAddress", lnAddressInput],
      ] as const
    ).find(([, value]) => !fitsContactText(value));
    if (tooLong) {
      setStatus(
        t("contactFieldTooLong")
          .replace("{field}", t(tooLong[0]))
          .replace("{max}", String(MAX_CONTACT_TEXT_LENGTH)),
      );
      return;
    }
    if (!fitsContactText(groupNamesJson)) {
      setStatus(t("contactGroupsTooLong"));
      return;
    }

    setIsSavingContact(true);

    let npub = rawNpub ? (normalizeNpubIdentifier(rawNpub) ?? rawNpub) : "";
    let lnAddress = lnAddressInput;

    if (rawNpub && rawNpub !== contactEditInitial?.npub.trim()) {
      const nip05Result = await resolveNip05Input(rawNpub, {
        proxyOrigin: config.lnurlProxyOrigin,
      });
      if (nip05Result.kind === "resolved") {
        npub = nip05Result.npub;
        const peer = decodeNpub(npub);
        if (peer && nip05Result.relays.length)
          void fetchPeerPreferences(peer, nip05Result.relays);
        if (
          !lnAddress &&
          nip05Result.identifier.domain === DEFAULT_NIP05_DOMAIN
        ) {
          lnAddress = nip05Result.identifier.identifier;
        }
      } else if (!editingId && !decodeNpub(npub)) {
        npub = "";
      } else if (nip05Result.kind === "not_found") {
        setStatus(
          t("nip05NotFound").replace(
            "{identifier}",
            nip05Result.identifier.identifier,
          ),
        );
        setIsSavingContact(false);
        return;
      } else if (nip05Result.kind === "error") {
        setStatus(
          t("nip05ResolveFailed").replace(
            "{identifier}",
            nip05Result.identifier.identifier,
          ),
        );
        setIsSavingContact(false);
        return;
      } else if (!decodeNpub(npub)) {
        setStatus(t("contactIdentifierInvalid"));
        setIsSavingContact(false);
        return;
      }
    }

    const currentProfileNpub = normalizeNpubIdentifier(currentNpub ?? "");

    if (npub && currentProfileNpub && npub === currentProfileNpub) {
      setStatus(t("contactIsYou"));
      navigate({ kind: "profile" });
      setIsSavingContact(false);
      return;
    }

    if (npub) {
      const duplicate = contacts.find((contact) => {
        if (editingId && contact.id === editingId) return false;
        return normalizeNpubIdentifier(contact.npub ?? "") === npub;
      });

      if (duplicate?.id) {
        // A new contact restores a deleted duplicate; an edit keeps its own row.
        if (!editingId && isDeletedContact(duplicate)) {
          await restoreDuplicate(ContactId.orThrow(duplicate.id));
          return;
        }
        setIsSavingContact(false);
        setStatus(t("contactExists"));
        navigate({ kind: "contact", id: ContactId.orThrow(duplicate.id) });
        return;
      }
    }

    const payload = toContactTextFields({
      name,
      npub,
      lnAddress,
      groupName: group,
      groupNamesJson: groups.length ? groupNamesJson : null,
    });
    const selectedNpub = normalizeNpubIdentifier(selectedContact?.npub ?? "");
    const cachedMetadata = npub
      ? (loadCachedProfile(kv, npub)?.metadata ?? undefined)
      : undefined;
    const publicProfile =
      editingId && selectedContact && npub && selectedNpub === npub
        ? resolveContactProfile(selectedContact, cachedMetadata)
        : getContactPublicProfile(npub, cachedMetadata);
    const createPayload: Mutable<Omit<ContactInsert, "id">> = {};
    if (payload.name) {
      createPayload.name = payload.name;
      if (name !== publicProfile.name) {
        createPayload.nameSetByUser = true;
      }
    } else {
      const publicName = toContactText(publicProfile.name);
      if (publicName) createPayload.name = publicName;
    }
    if (payload.npub) createPayload.npub = payload.npub;
    if (payload.lnAddress) {
      createPayload.lnAddress = payload.lnAddress;
      if (lnAddress.toLowerCase() !== publicProfile.lnAddress.toLowerCase()) {
        createPayload.lnAddressSetByUser = true;
      }
    } else {
      const publicLnAddress = toContactText(publicProfile.lnAddress);
      if (publicLnAddress) createPayload.lnAddress = publicLnAddress;
    }
    if (payload.groupName) createPayload.groupName = payload.groupName;
    if (payload.groupNamesJson)
      createPayload.groupNamesJson = payload.groupNamesJson;

    if (editingId) {
      // Build update payload with only changed fields to minimize history entries.
      const initial = contactEditInitial;
      const changedFields: ContactFieldsPatch = { id: editingId };

      if (initial?.id === editingId) {
        const nextName = payload.name ? payload.name : null;
        const nextNpub = payload.npub ? payload.npub : null;
        const nextLn = payload.lnAddress ? payload.lnAddress : null;
        const nextGroup = payload.groupName ? payload.groupName : null;
        const nextGroupsJson = payload.groupNamesJson
          ? payload.groupNamesJson
          : null;

        const prevName = initial.name || null;
        const prevNpub = initial.npub || null;
        const prevLn = initial.lnAddress || null;
        const prevGroup = initial.groups[0] ?? null;
        const prevGroupsJson = initial.groups.length
          ? serializeContactGroups(initial.groups)
          : null;

        if ((prevName ?? "") !== (nextName ?? "")) {
          changedFields.name = payload.name;
        }
        if ((prevNpub ?? "") !== (nextNpub ?? "")) {
          changedFields.npub = payload.npub;

          if (!name && !selectedContact?.nameSetByUser) {
            changedFields.name = null;
          }
          if (!lnAddress && !selectedContact?.lnAddressSetByUser) {
            changedFields.lnAddress = null;
          }
        }
        if ((prevLn ?? "") !== (nextLn ?? "")) {
          changedFields.lnAddress = payload.lnAddress;
        }
        if ((prevGroup ?? "") !== (nextGroup ?? "")) {
          changedFields.groupName = payload.groupName;
        }
        if ((prevGroupsJson ?? "") !== (nextGroupsJson ?? "")) {
          changedFields.groupNamesJson = payload.groupNamesJson;
        }
      } else {
        // Fallback: if we don't have initial data, update all fields.
        Object.assign(changedFields, payload);
      }

      // A typed value that differs from the profile is a user override;
      // otherwise the row keeps mirroring the profile, so store the public
      // value (the row is the display source) and clear the flag.
      if (changedFields.name !== undefined) {
        const isNameOverride = Boolean(name) && name !== publicProfile.name;
        changedFields.nameSetByUser = isNameOverride ? true : null;
        if (!isNameOverride) {
          changedFields.name = toContactText(publicProfile.name);
        }
      }

      if (changedFields.lnAddress !== undefined) {
        const isLnAddressOverride =
          Boolean(lnAddress) &&
          lnAddress.toLowerCase() !== publicProfile.lnAddress.toLowerCase();
        changedFields.lnAddressSetByUser = isLnAddressOverride ? true : null;
        if (!isLnAddressOverride) {
          changedFields.lnAddress = toContactText(publicProfile.lnAddress);
        }
      }

      // Only update if there are actual changes (besides just the id).
      if (Object.keys(changedFields).length > 1) {
        const result = await updateContactFields(changedFields);
        if (result.ok) {
          setStatus(t("contactUpdated"));
        } else {
          setStatus(t("contactSaveFailed"));
          setIsSavingContact(false);
          return;
        }
      } else {
        setStatus(t("contactUpdated"));
      }
    } else {
      const id = createId<"Contact">();
      const result = await runContactWrite(
        "save",
        id,
        contactsRepository.insert({ id, ...createPayload }),
      );
      if (result.ok) {
        setRecentlyAddedContactId(id);
        setStatus(t("contactSaved"));
      } else {
        setStatus(t("contactSaveFailed"));
        setIsSavingContact(false);
        return;
      }
    }

    if (screen === "contactEdit" && editingId) {
      navigate({ kind: "contact", id: editingId });
      setIsSavingContact(false);
      return;
    }

    clearContactForm();
    navigate({ kind: "contacts" });
    setIsSavingContact(false);
  }, [
    fetchPeerPreferences,
    setIsSavingContact,
    clearContactForm,
    contactEditInitial,
    contacts,
    config.lnurlProxyOrigin,
    contactsRepository,
    currentNpub,
    editingId,
    form,
    isSavingContact,
    kv,
    navigate,
    restoreDuplicate,
    screen,
    selectedContact,
    setRecentlyAddedContactId,
    setStatus,
    t,
    updateContactFields,
  ]);

  const { resolveExactContact, toSearchCandidate } = useContactCandidates(
    contacts,
    currentNpub,
  );

  const searchProfileCandidates = React.useCallback(
    async (
      rawQuery: string,
      onCandidates: (candidates: ContactSearchCandidate[]) => void,
    ): Promise<ContactSearchCandidate[]> => {
      // An npub is an exact identifier; text search would only add noise.
      if (/^npub1/i.test(normalizeNpubIdentifier(rawQuery) ?? "")) return [];
      const toCandidates = (hits: ReadonlyArray<ProfileSearchHit>) =>
        hits.map((hit) => {
          const npub = encodeNpub(hit.pubkey);
          const { metadata } = cacheNewestProfile(kv, npub, hit);
          return toSearchCandidate(npub, metadata, rawQuery, {
            isExactMatch: false,
            lnAddress: "",
            name: "",
          });
        });
      const exit = await searchProfilesOneShot({
        options: {
          limit: CONTACT_SEARCH_RESULT_LIMIT,
          searchRelays: makeNostrRelays(config.nostrRelays).searchRelays,
          // Linky users first; fresh accounts carry only the synthetic
          // `npub…@linky.fit` lud16, so the raw suffix is the signal.
          preferredDomains: [DEFAULT_NIP05_DOMAIN],
          onHits: (hits) => onCandidates(toCandidates(hits)),
        },
        query: rawQuery,
      });
      return Exit.isFailure(exit) ? [] : toCandidates(exit.value);
    },
    [config.nostrRelays, kv, searchProfilesOneShot, toSearchCandidate],
  );

  /**
   * Two concurrent lookups; `onProgress` receives the merged list every time
   * either one learns something, with the exact (npub / NIP-05) candidate
   * always first. The returned promise settles when both are done.
   */
  const searchNewContact = React.useCallback(
    async (
      query?: string,
      onProgress?: (result: ContactSearchResult) => void,
    ): Promise<ContactSearchResult> => {
      if (screen !== "contactNew") return { kind: "empty" };

      const rawQuery = normalizeContactSearchQuery(query ?? form.npub);
      if (!rawQuery) return { kind: "empty" };

      let exact: ContactSearchCandidate | null = null;
      let searched: ContactSearchCandidate[] = [];
      const mergeCandidates = (): ContactSearchCandidate[] => {
        const contacts: ContactSearchCandidate[] = exact ? [exact] : [];
        // Once the domain verified the identifier, other profiles claiming it are impostors.
        const verifiedNip05 = exact?.nip05Verified
          ? exact.nip05.toLowerCase()
          : null;
        for (const candidate of searched) {
          if (contacts.length >= CONTACT_SEARCH_RESULT_LIMIT) break;
          if (contacts.some((known) => known.npub === candidate.npub)) continue;
          if (verifiedNip05 && candidate.nip05.toLowerCase() === verifiedNip05)
            continue;
          contacts.push(candidate);
        }
        return contacts;
      };
      const publishProgress = () => {
        const contacts = mergeCandidates();
        if (contacts.length > 0) onProgress?.({ contacts, kind: "found" });
      };

      const [exactResult] = await Promise.all([
        resolveExactContact(rawQuery, (candidate) => {
          exact = candidate;
          publishProgress();
        }),
        searchProfileCandidates(rawQuery, (candidates) => {
          searched = candidates;
          publishProgress();
        }),
      ]);

      const contacts = mergeCandidates();
      if (contacts.length > 0) return { contacts, kind: "found" };
      if (exactResult.kind === "error") {
        return { identifier: exactResult.identifier, kind: "error" };
      }
      return { kind: "not_found", query: rawQuery };
    },
    [form.npub, resolveExactContact, screen, searchProfileCandidates],
  );

  const addNewContactFromSearchResult = React.useCallback(
    async (candidate: ContactSearchCandidate) => {
      if (isSavingContact) return;

      const npub = normalizeNpubIdentifier(candidate.npub);
      if (!npub) {
        setStatus(t("contactIdentifierInvalid"));
        return;
      }

      const currentProfileNpub = normalizeNpubIdentifier(currentNpub ?? "");
      if (currentProfileNpub && npub === currentProfileNpub) {
        setStatus(t("contactIsYou"));
        navigate({ kind: "profile" });
        return;
      }

      const duplicate = contacts.find(
        (contact) => normalizeNpubIdentifier(contact.npub ?? "") === npub,
      );
      if (duplicate?.id) {
        if (isDeletedContact(duplicate)) {
          await restoreDuplicate(ContactId.orThrow(duplicate.id));
          return;
        }
        setStatus(t("contactExists"));
        navigate({ kind: "contact", id: ContactId.orThrow(duplicate.id) });
        return;
      }

      const parsedNpub = toContactText(npub);
      if (parsedNpub === null) {
        setStatus(t("contactIdentifierInvalid"));
        return;
      }
      const createPayload: Mutable<Omit<ContactInsert, "id">> = {
        npub: parsedNpub,
      };
      const parsedName = toContactText(candidate.name);
      if (parsedName !== null) createPayload.name = parsedName;
      const parsedLnAddress = toContactText(candidate.lnAddress);
      if (parsedLnAddress !== null) createPayload.lnAddress = parsedLnAddress;

      setIsSavingContact(true);
      const id = createId<"Contact">();
      const result = await runContactWrite(
        "save",
        id,
        contactsRepository.insert({ id, ...createPayload }),
      );

      if (!result.ok) {
        setStatus(t("contactSaveFailed"));
        setIsSavingContact(false);
        return;
      }

      setRecentlyAddedContactId(id);
      setStatus(t("contactSaved"));
      clearContactForm();
      navigate({ kind: "contacts" });
      setIsSavingContact(false);
    },
    [
      setIsSavingContact,
      clearContactForm,
      contacts,
      contactsRepository,
      currentNpub,
      isSavingContact,
      navigate,
      restoreDuplicate,
      setRecentlyAddedContactId,
      setStatus,
      t,
    ],
  );

  const addNewContactFromIdentifier = React.useCallback(
    async (identifier: string) => {
      const result = await searchNewContact(identifier);
      if (result.kind === "found") {
        const [bestMatch] = result.contacts;
        if (bestMatch) await addNewContactFromSearchResult(bestMatch);
        return;
      }

      if (result.kind === "error") {
        setStatus(
          t("nip05ResolveFailed").replace("{identifier}", result.identifier),
        );
        return;
      }

      if (result.kind === "not_found") {
        setStatus(t("contactSearchNoResult"));
      }
    },
    [addNewContactFromSearchResult, searchNewContact, setStatus, t],
  );

  // Drops the local override: writes the watch-fed cached profile value into
  // the row (the pubkey is watched, so the cache is as fresh as the relays)
  // and empties the form field, so the public value shows as placeholder.
  const resetEditedContactFieldFromNostr = React.useCallback(
    (field: "name" | "lnAddress") => {
      if (screen !== "contactEdit") return;
      if (!editingId) return;

      setForm((prev) => ({ ...prev, [field]: "" }));
      // The row belongs to another npub; saving writes the typed one with its public value.
      if (form.npub.trim() !== (selectedContact?.npub ?? "").trim()) return;

      const npub = normalizeNpubIdentifier(form.npub);
      const metadata = npub
        ? (loadCachedProfile(kv, npub)?.metadata ?? null)
        : null;

      if (field === "name") {
        const bestName = metadata ? getBestNostrName(metadata) : null;
        void updateContactFields({
          id: editingId,
          name: toContactText(bestName),
          nameSetByUser: null,
        });
      } else {
        const ln = getContactPublicProfile(npub, metadata).lnAddress;
        void updateContactFields({
          id: editingId,
          lnAddress: toContactText(ln),
          lnAddressSetByUser: null,
        });
      }

      setContactEditInitial((prev) =>
        prev && prev.id === editingId ? { ...prev, [field]: "" } : prev,
      );
    },
    [
      editingId,
      form.npub,
      kv,
      screen,
      selectedContact?.npub,
      setContactEditInitial,
      setForm,
      updateContactFields,
    ],
  );

  const contactEditsSavable = React.useMemo(() => {
    if (!editingId) return false;
    if (screen !== "contactEdit") return false;
    const initial = contactEditInitial;
    if (!initial || initial.id !== editingId) return false;

    const name = form.name.trim();
    const npub = form.npub.trim();
    const lnAddress = form.lnAddress.trim();
    const groups = serializeContactGroups(getContactFormGroups(form));

    const hasRequired = Boolean(name || npub || lnAddress);
    if (!hasRequired) return false;

    const dirty =
      name !== initial.name.trim() ||
      npub !== initial.npub.trim() ||
      lnAddress !== initial.lnAddress.trim() ||
      groups !== serializeContactGroups(initial.groups);

    return dirty;
  }, [contactEditInitial, editingId, form, screen]);

  return {
    addNewContactFromIdentifier,
    addNewContactFromSearchResult,
    clearContactForm,
    contactEditsSavable,
    contactNewStep,
    contactSuggestions,
    editingId,
    form,
    handleSaveContact,
    isSavingContact,
    selectedContactPublicProfile,
    resetEditedContactFieldFromNostr,
    searchNewContact,
    setContactNewStep,
    setForm,
  };
};

/** The length of a contact's text columns; the group list is stored as one JSON text. */
export const MAX_CONTACT_TEXT_LENGTH = 1000;

export const fitsContactText = (value: string): boolean =>
  value.trim().length <= MAX_CONTACT_TEXT_LENGTH;

export const toContactText = (
  value: string | null | undefined,
): string | null => {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 && fitsContactText(trimmed) ? trimmed : null;
};

interface ContactTextFields {
  name?: string | null | undefined;
  npub?: string | null | undefined;
  lnAddress?: string | null | undefined;
  groupName?: string | null | undefined;
  groupNamesJson?: string | null | undefined;
}

export const toContactTextFields = (contact: ContactTextFields) => ({
  name: toContactText(contact.name),
  npub: toContactText(contact.npub),
  lnAddress: toContactText(contact.lnAddress),
  groupName: toContactText(contact.groupName),
  groupNamesJson: toContactText(contact.groupNamesJson),
});

import type { ContactId } from "@linky-fit/linksync";
import type { ContactsGuideState } from "../state/shell/guide";
import type { ContactsGuideKey } from "../types/appTypes";

/** A screen the user is on, by the route name both apps use, with the contact it shows. */
export interface ContactsGuideVisit {
  readonly contactId: ContactId | null;
  readonly kind: string;
}

/** What the walkthrough does after the user moved. */
export interface ContactsGuideFollow {
  /** The step to show; null ends the walkthrough, absent keeps the step. */
  readonly step?: number | null;
  /** The contact the walkthrough leads to from now on. */
  readonly targetContactId?: ContactId;
}

interface FollowContactsGuideInput {
  readonly beaconEnabled: boolean;
  readonly current: ContactsGuideVisit;
  readonly guide: ContactsGuideState;
  readonly prev: ContactsGuideVisit | null;
  readonly stepId: string;
  /** The user has done the walkthrough's task. */
  readonly taskDone: boolean;
}

/** Steps that advance when the user goes from one screen to another, by step id. */
const ADVANCE_ON: Readonly<
  Record<string, { from: string; to: string; step: number }>
> = {
  add_contact_1: { from: "contacts", to: "profile", step: 1 },
  add_contact_2: { from: "profile", to: "contacts", step: 2 },
  add_contact_3: { from: "contacts", to: "contactNew", step: 3 },
  topup_1: { from: "contacts", to: "wallet", step: 1 },
  topup_2: { from: "wallet", to: "topup", step: 2 },
  topup_3: { from: "topup", to: "topupInvoice", step: 3 },
  pay_1: { from: "contacts", to: "chat", step: 1 },
  pay_2: { from: "chat", to: "contactPay", step: 2 },
  message_1: { from: "contacts", to: "chat", step: 1 },
  linky_name_1: { from: "contacts", to: "profile", step: 1 },
  linky_name_2: { from: "profile", to: "profileEdit", step: 2 },
  groups_1: { from: "contacts", to: "chat", step: 1 },
  groups_2: { from: "chat", to: "contactEdit", step: 2 },
  proxy_payment_1: { from: "contacts", to: "collaboration", step: 1 },
  beacon_1: { from: "contacts", to: "collaboration", step: 1 },
  listings_1: { from: "contacts", to: "collaboration", step: 1 },
  proxy_payment_2: { from: "collaboration", to: "proxyPayments", step: 2 },
  listings_2: { from: "collaboration", to: "listings", step: 2 },
  listings_3: { from: "listings", to: "listingNew", step: 3 },
  beacon_2: { from: "collaboration", to: "cash", step: 2 },
  backup_keys_1: { from: "contacts", to: "settings", step: 1 },
  support_1: { from: "contacts", to: "settings", step: 1 },
  support_2: { from: "settings", to: "settingsSupport", step: 2 },
  backup_keys_2: { from: "settings", to: "settingsMasterKeys", step: 2 },
};

/** Tasks whose walkthrough starts from a contact card, which opens the conversation. */
const STARTS_FROM_CONTACT: ReadonlySet<ContactsGuideKey> = new Set([
  "groups",
  "message",
  "pay",
]);

const stepAfterMove = ({
  beaconEnabled,
  current,
  guide,
  prev,
  stepId,
}: FollowContactsGuideInput): number | null | undefined => {
  const advance = ADVANCE_ON[stepId];
  if (advance)
    return prev?.kind === advance.from && current.kind === advance.to
      ? advance.step
      : undefined;
  const left = (kind: string) => prev?.kind === kind && current.kind !== kind;
  if (stepId === "add_contact_4" && left("contactNew")) return null;
  // Saving or leaving the edit form ends the group part; what is left is
  // mentioning the group in a conversation.
  if (stepId === "groups_3" && left("contactEdit")) return 3;
  if (stepId === "beacon_3" && beaconEnabled && !guide.doneAtStart) return 3;
  return undefined;
};

/**
 * Follows the user's move from `prev` to `current` while a walkthrough shows
 * the step `stepId`: advances the step the user just did, ends the walkthrough
 * when its task got done (unless it replays a done task), and keeps the
 * contact a contact card opened as the one the walkthrough leads to.
 */
export const followContactsGuide = (
  input: FollowContactsGuideInput,
): ContactsGuideFollow => {
  const { current, guide, prev, taskDone } = input;
  const openedContact =
    STARTS_FROM_CONTACT.has(guide.task) &&
    prev?.kind === "contacts" &&
    current.kind === "chat"
      ? current.contactId
      : null;
  const step = !guide.doneAtStart && taskDone ? null : stepAfterMove(input);
  return {
    ...(step === undefined ? {} : { step }),
    ...(openedContact ? { targetContactId: openedContact } : {}),
  };
};

/** What tells each task done, for the tasks whose walkthrough ends once the user does them. */
export interface ContactsGuideDoneFlags {
  readonly cashuBalance: number;
  readonly hasBackedUpKeys: boolean;
  readonly hasLinkyName: boolean;
  readonly hasListings: boolean;
  readonly hasPaid: boolean;
  readonly hasSentMessage: boolean;
  readonly hasSupported: boolean;
}

/** Tasks the walkthrough ends on its own once the user completes them. */
export const contactsGuideDoneByTask = ({
  cashuBalance,
  hasBackedUpKeys,
  hasLinkyName,
  hasListings,
  hasPaid,
  hasSentMessage,
  hasSupported,
}: ContactsGuideDoneFlags): Partial<Record<ContactsGuideKey, boolean>> => ({
  backup_keys: hasBackedUpKeys,
  linky_name: hasLinkyName,
  listings: hasListings,
  message: hasSentMessage,
  pay: hasPaid,
  support: hasSupported,
  topup: cashuBalance > 0,
});

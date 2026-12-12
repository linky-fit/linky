import type { ContactId } from "@linky-fit/linksync";
import { keep } from "../platform";
export const unknownNamesAtom = keep<Readonly<Record<string, string | null>>>(
  {},
);
export const pendingUnknownContactAddAtom = keep<{
  readonly sourceContactId: string;
  readonly targetNpub: string;
} | null>(null);
export interface PendingContactsGroupAssignment {
  readonly messageId: string;
  readonly savedContactIds: ContactId[];
}
export const pendingContactsGroupAssignmentAtom =
  keep<PendingContactsGroupAssignment | null>(null);

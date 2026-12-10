import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { getContactGroups } from "../../utils/contactGroups";
import { getContactName, isDeletedContact } from "../../utils/contactName";
import {
  keepUnchangedMap,
  keepUnchangedRows,
  sameItems,
} from "../../utils/structuralSharing";
import {
  joinContactChatState,
  type ContactWithChatState,
} from "../../lib/contactChatState";
import { liveAtom } from "../session/live";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
} from "../session/store";

const NO_ROWS: ReadonlyArray<never> = [];

/**
 * A live read's rows, empty until the first read answers. A re-read keeps
 * the previous rows meanwhile, and dependents only hear of new rows.
 */
export const liveRowsAtom = <A>(
  live: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<A>, unknown>>,
) =>
  Atom.keepAlive(
    Atom.readable((get) =>
      Option.getOrElse(AsyncResult.value(get(live)), () => NO_ROWS),
    ),
  );

export const contactRowsResultAtom = liveAtom(
  contactsRepositoryAtom,
  (contacts) => contacts,
  "contacts",
);

/** Whether the saved contacts were read once, so an empty list means there are none. */
export const contactsLoadedAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(contactRowsResultAtom))),
);

export const conversationRowsResultAtom = liveAtom(
  conversationsRepositoryAtom,
  (conversations) => conversations,
  "conversations",
);

export const contactRowsAtom = liveRowsAtom(contactRowsResultAtom);

export const conversationRowsAtom = liveRowsAtom(conversationRowsResultAtom);

const withNormalizedName = (
  row: ContactWithChatState,
): ContactWithChatState => {
  const name = getContactName(row);
  if (name === (row.name ?? "")) return row;
  return { ...row, name: name.length > 0 && name.length <= 1000 ? name : null };
};

/** The saved contacts with their conversation's read cursors, newest first. */
export const contactsAtom = Atom.keepAlive(
  Atom.readable((get) =>
    keepUnchangedRows(
      Option.getOrUndefined(get.self<ContactWithChatState[]>()),
      joinContactChatState(get(contactRowsAtom), get(conversationRowsAtom))
        .map(withNormalizedName)
        .sort((a, b) =>
          b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0,
        ),
    ),
  ),
);

export interface ContactGroups {
  /** Unarchived contacts per group. */
  readonly groupCounts: ReadonlyMap<string, number>;
  /** The groups, largest first. */
  readonly groupNames: string[];
  readonly ungroupedCount: number;
}

export const contactGroupsAtom = Atom.keepAlive(
  Atom.readable((get): ContactGroups => {
    const counts = new Map<string, number>();
    let ungrouped = 0;

    for (const contact of get(contactsAtom)) {
      if (isDeletedContact(contact)) continue;

      const groups = getContactGroups(contact);
      if (groups.length === 0) {
        ungrouped += 1;
        continue;
      }
      for (const group of groups) {
        counts.set(group, (counts.get(group) ?? 0) + 1);
      }
    }

    const names = Array.from(counts.entries())
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0]);
      })
      .map(([name]) => name);

    const previous = Option.getOrUndefined(get.self<ContactGroups>());
    if (
      previous !== undefined &&
      previous.ungroupedCount === ungrouped &&
      sameItems(previous.groupNames, names) &&
      keepUnchangedMap(previous.groupCounts, counts) === previous.groupCounts
    ) {
      return previous;
    }

    return {
      groupCounts: counts,
      groupNames: names,
      ungroupedCount: ungrouped,
    };
  }),
);

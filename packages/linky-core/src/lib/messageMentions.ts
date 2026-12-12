import type { SharedListing } from "@linky-fit/linkstr";

interface MessageMentionContact {
  groupName: string | null;
  groupNames?: readonly string[];
  name: string;
  npub: string;
  statusNames: string[];
}

export interface MessageMentionListing {
  readonly authorName: string | null;
  readonly shared: SharedListing;
}

interface MessageMentionQuery {
  end: number;
  query: string;
  start: number;
}

export type MessageMentionSuggestion =
  | { kind: "contact"; contact: MessageMentionContact }
  | { kind: "group"; groupName: string; contacts: MessageMentionContact[] };

const norm = (v: string): string => v.trim().toLocaleLowerCase();

export const getMessageMentionQuery = (
  value: string,
  caret: number,
): MessageMentionQuery | null => {
  const end = Math.max(0, Math.min(caret, value.length));
  const match = value.slice(0, end).match(/(?:^|\s)@([^\s@]*)$/u);
  if (!match) return null;
  const query = match[1] ?? "";
  return { end, query, start: end - query.length - 1 };
};

export const getMessageMentionSuggestions = (
  contacts: readonly MessageMentionContact[],
  query: string,
  groupExcludedNpub?: string | null,
): MessageMentionSuggestion[] => {
  const q = norm(query);
  const matches = (v: string) => !q || norm(v).includes(q);
  const byGroup = new Map<string, MessageMentionContact[]>();
  for (const c of contacts) {
    if (!c.npub || c.npub === groupExcludedNpub) continue;
    for (const raw of [...(c.groupNames ?? [c.groupName]), ...c.statusNames]) {
      const g = (raw ?? "").trim();
      if (!g || !matches(g)) continue;
      const list = byGroup.get(g) ?? [];
      if (!list.some((x) => x.npub === c.npub)) list.push(c);
      byGroup.set(g, list);
    }
  }
  return [
    ...[...byGroup.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(
        ([groupName, list]): MessageMentionSuggestion => ({
          kind: "group",
          groupName,
          contacts: list,
        }),
      ),
    ...contacts
      .filter((c) => c.name && c.npub && matches(c.name))
      .map(
        (contact): MessageMentionSuggestion => ({ kind: "contact", contact }),
      ),
  ].slice(0, 8);
};

export const getListingMentionSuggestions = (
  listings: readonly MessageMentionListing[],
  query: string,
): MessageMentionListing[] => {
  const q = norm(query);
  return listings
    .filter((l) => norm(l.shared.listing.title).includes(q))
    .slice(0, 3);
};

export const removeMessageMentionQuery = (
  value: string,
  m: MessageMentionQuery,
): { caret: number; value: string } => ({
  caret: m.start,
  value: `${value.slice(0, m.start)}${value.slice(m.end)}`,
});

export const applyMessageMentionSuggestion = (
  value: string,
  m: MessageMentionQuery,
  s: MessageMentionSuggestion,
): { caret: number; value: string } => {
  const npubs =
    s.kind === "contact" ? [s.contact.npub] : s.contacts.map((c) => c.npub);
  const rep = `${[...new Set(npubs)].join(" ")} `;
  return {
    caret: m.start + rep.length,
    value: `${value.slice(0, m.start)}${rep}${value.slice(m.end)}`,
  };
};

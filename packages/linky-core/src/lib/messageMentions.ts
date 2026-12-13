import type { SharedListing } from "@linky-fit/linkstr";
interface Contact {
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
type Query = { end: number; query: string; start: number };
export type MessageMentionSuggestion =
  | { kind: "contact"; contact: Contact }
  | { kind: "group"; groupName: string; contacts: Contact[] };
const norm = (v: string) => v.trim().toLocaleLowerCase();
export const getMessageMentionQuery = (
  v: string,
  caret: number,
): Query | null => {
  const end = Math.max(0, Math.min(caret, v.length));
  const m = v.slice(0, end).match(/(?:^|\s)@([^\s@]*)$/u);
  if (!m) return null;
  const query = m[1] ?? "";
  return { end, query, start: end - query.length - 1 };
};
export const getMessageMentionSuggestions = (
  contacts: readonly Contact[],
  query: string,
  excl?: string | null,
): MessageMentionSuggestion[] => {
  const q = norm(query);
  const ok = (v: string) => !q || norm(v).includes(q);
  const groups = new Map<string, Contact[]>();
  for (const c of contacts) {
    if (!c.npub || c.npub === excl) continue;
    for (const raw of [...(c.groupNames ?? [c.groupName]), ...c.statusNames]) {
      const g = (raw ?? "").trim();
      if (!g || !ok(g)) continue;
      const list = groups.get(g) ?? [];
      if (!list.some((x) => x.npub === c.npub)) list.push(c);
      groups.set(g, list);
    }
  }
  const gItems: MessageMentionSuggestion[] = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([groupName, list]) => ({ kind: "group", groupName, contacts: list }));
  const cItems: MessageMentionSuggestion[] = contacts
    .filter((c) => c.name && c.npub && ok(c.name))
    .map((contact) => ({ kind: "contact", contact }));
  return [...gItems, ...cItems].slice(0, 8);
};
export const getListingMentionSuggestions = (
  listings: readonly MessageMentionListing[],
  query: string,
) =>
  listings
    .filter((l) => norm(l.shared.listing.title).includes(norm(query)))
    .slice(0, 3);
export const removeMessageMentionQuery = (v: string, m: Query) => ({
  caret: m.start,
  value: `${v.slice(0, m.start)}${v.slice(m.end)}`,
});
export const applyMessageMentionSuggestion = (
  v: string,
  m: Query,
  s: MessageMentionSuggestion,
) => {
  const npubs =
    s.kind === "contact" ? [s.contact.npub] : s.contacts.map((c) => c.npub);
  const rep = `${[...new Set(npubs)].join(" ")} `;
  return {
    caret: m.start + rep.length,
    value: `${v.slice(0, m.start)}${rep}${v.slice(m.end)}`,
  };
};

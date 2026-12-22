import type { ContactReport, Pubkey } from "@linky-fit/linkstr";
import { listingKey } from "@linky-fit/linksync";
import type { PeerListingsByPubkey } from "../state/contacts/listings";

export type ReportTarget = Omit<ContactReport, "at">;
export const reportKey = ({ author, listingId }: ReportTarget) =>
  listingId === undefined ? author : listingKey(author, listingId);

export type Dismissals = Readonly<
  Record<string, Readonly<Record<string, number>>>
>;
type Reporters = ReadonlyMap<Pubkey, number>;

export const reportsFromContacts = (
  contacts: readonly Pubkey[],
  peers: PeerListingsByPubkey,
) => {
  const byTarget = new Map<string, Map<Pubkey, number>>();
  for (const contact of contacts) {
    for (const report of peers[contact]?.document.reports ?? []) {
      if (report.author === contact) continue;
      const key = reportKey(report);
      const reporters = byTarget.get(key) ?? new Map<Pubkey, number>();
      reporters.set(contact, report.at);
      byTarget.set(key, reporters);
    }
  }
  return byTarget;
};

export const shouldWarn = (
  reporters: Reporters | undefined,
  seen: Dismissals[string] | undefined,
) => !!reporters && [...reporters].some(([key, at]) => seen?.[key] !== at);

export const automaticHides = (
  reports: ReadonlyMap<string, Reporters>,
  dismissals: Dismissals,
) => {
  const hidden = new Set<string>();
  for (const [key, reporters] of reports) {
    if (
      key.includes(":") &&
      reporters.size >= 3 &&
      shouldWarn(reporters, dismissals[key])
    )
      hidden.add(key);
  }
  return hidden;
};

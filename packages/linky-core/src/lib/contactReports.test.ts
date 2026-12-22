import { makeIdentity } from "@linky-fit/linkstr/testing";
import { ListingsDocument } from "@linky-fit/linkstr";
import { listingKey } from "@linky-fit/linksync";
import {
  reportsFromContacts,
  shouldWarn,
  automaticHides,
} from "./contactReports";

it("counts each direct contact once, leaves people unblocked and shows fresh warnings after dismissal", () => {
  const [one, two, three, other] = [
    makeIdentity().pubkey,
    makeIdentity().pubkey,
    makeIdentity().pubkey,
    makeIdentity().pubkey,
  ] as const;
  const author = makeIdentity().pubkey;
  const key = listingKey(author, "eggs");
  const report = { author, listingId: "eggs", at: 1 };
  const peer = {
    updatedAt: 2,
    document: new ListingsDocument({
      reports: [report, report, { author, at: 1 }],
    }),
  };
  const peers = { [one]: peer, [two]: peer, [three]: peer, [other]: peer };
  const first = reportsFromContacts([one, two, one], peers);
  expect(first.get(author)?.size).toBe(2);
  expect(automaticHides(first, {}).size).toBe(0);
  const all = reportsFromContacts([one, two, three], peers);
  expect(automaticHides(all, {})).toEqual(new Set([key]));
  const dismissed = Object.fromEntries(all.get(key) ?? []);
  expect(automaticHides(all, { [key]: dismissed }).size).toBe(0);
  expect(shouldWarn(first.get(key), dismissed)).toBe(false);
  expect(shouldWarn(all.get(key), { [one]: 1, [two]: 1 })).toBe(true);
  expect(shouldWarn(new Map([[one, 2]]), dismissed)).toBe(true);
  expect(
    reportsFromContacts([one], {
      [one]: { ...peer, document: new ListingsDocument({}) },
    }).size,
  ).toBe(0);
});

import { createIdFromString } from "@linky-fit/domain";
import { ContactReport, Pubkey } from "@linky-fit/linkstr";
import { Effect, Option, Schema } from "effect";
import type { LinkyStore } from "../model/store";
import { domainTableRepository } from "./domainRepository";

const reportJson = Schema.fromJsonString(ContactReport);
const decode = Schema.decodeUnknownOption(reportJson);
const keyFor = (owner: Pubkey) => "contactReport/" + owner;
const idFor = (owner: Pubkey, report: ContactReport) =>
  createIdFromString<"Setting">(
    JSON.stringify([keyFor(owner), report.author, report.listingId]),
  );

/** One private setting per reporting identity and subject. Removing it withdraws the report. */
export const makeContactReportsRepository = (store: LinkyStore) => {
  const table = domainTableRepository(store, "meta", "setting");
  return {
    subscribe: table.subscribe,
    all: Effect.map(table.all, (rows) =>
      rows.flatMap((row) => {
        if (!row.key?.startsWith("contactReport/")) return [];
        const owner = row.key.slice("contactReport/".length);
        if (!Schema.is(Pubkey)(owner)) return [];
        const report = Option.getOrNull(decode(row.value));
        return report ? [{ owner, report }] : [];
      }),
    ),

    save: (owner: Pubkey, report: ContactReport) =>
      table.insert({
        id: idFor(owner, report),
        key: keyFor(owner),
        value: Schema.encodeSync(reportJson)(report),
      }),
    withdraw: (owner: Pubkey, report: ContactReport) =>
      table.remove(idFor(owner, report)),
  };
};

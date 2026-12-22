import { Option, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { type ContactReport } from "@linky-fit/linkstr";
import { reportAppLog } from "../../inspector/appLog";
import {
  automaticHides,
  reportsFromContacts,
  type Dismissals,
  type ReportTarget,
} from "../../lib/contactReports";
import { listingsRecipients } from "../../lib/listingAudience";
import { readKvJson, writeKvJson } from "../../utils/storage";
import { platformAtom } from "../platform";
import { liveAtom } from "../session/live";
import { currentPubkeyAtom } from "../session/session";
import { contactReportsRepositoryAtom } from "../session/store";
import { blockListAtom } from "./blockList";
import { peerListingsAtom } from "./listings";
import { contactRowsAtom } from "./readModel";

export const logModeration = (
  action: "report" | "withdraw" | "dismiss",
  target: ReportTarget,
) =>
  reportAppLog({
    tag: "moderation.changed",
    summary: action + " · " + (target.listingId ? "listing" : "person"),
    payload: { action },
  });

const ownRows = liveAtom(contactReportsRepositoryAtom, (r) => r);
export const ownReportsAtom = Atom.readable(
  (get): readonly ContactReport[] | undefined => {
    const me = get(currentPubkeyAtom);
    return Option.getOrUndefined(AsyncResult.value(get(ownRows)))?.flatMap(
      (row) => (row.owner === me ? [row.report] : []),
    );
  },
);

export const contactReportsAtom = Atom.readable((get) => {
  const sources = listingsRecipients(
    get(contactRowsAtom),
    get(blockListAtom),
    get(currentPubkeyAtom),
  );
  return reportsFromContacts(
    sources.map((r) => r.pubkey),
    get(peerListingsAtom),
  );
});

const seenKey = Atom.readable(
  (get) => "linky.warnings.seen.v1." + get(currentPubkeyAtom),
);
export const dismissalsAtom = Atom.keepAlive(
  Atom.writable(
    (get): Dismissals =>
      readKvJson(
        get(platformAtom).kv,
        get(seenKey),
        Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Int)),
        {},
      ),
    (ctx, next: Dismissals) => {
      writeKvJson(ctx.get(platformAtom).kv, ctx.get(seenKey), next);
      ctx.setSelf(next);
    },
  ),
);
export const automaticallyHiddenAtom = Atom.readable((get) =>
  automaticHides(get(contactReportsAtom), get(dismissalsAtom)),
);

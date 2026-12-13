// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import * as Sync from "@linky-fit/linksync";
import { Effect } from "effect";
import { useEffect, useRef } from "react";
import * as M from "../../lib/hiddenListingsMigration";
import { runWrite } from "../../lib/storeWrite";
import type { KeyValuePort } from "../../platform/ports";
import { emitInspector } from "../helpers";

type Params = {
  readonly contactRows: ReadonlyArray<Sync.ContactRecord>;
  readonly contactsRepository: Pick<Sync.ContactsRepository, "update">;
  readonly hiddenListingsRepository: Pick<
    Sync.HiddenListingsRepository,
    "insertIfAbsent"
  >;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
};
export const useHiddenListingsMigration = (p: Params): void => {
  const {
    contactRows: rows,
    contactsRepository: cRepo,
    hiddenListingsRepository: hRepo,
    hydrated: hyd,
    kv,
  } = p;
  const busy = useRef(false);
  useEffect(() => {
    if (!hyd || busy.current) return;
    const m = M.hiddenListingsToMove(M.readLocalHiddenListings(kv), rows);
    if (!m.moves.length && !m.contactsToClear.length) return;
    busy.current = true;
    const work = Effect.gen(function* () {
      for (const { author: authorPubkey, listingId } of m.moves) {
        const id = Sync.hiddenListingIdFor(authorPubkey, listingId);
        yield* hRepo.insertIfAbsent({ id, authorPubkey, listingId });
      }
      for (const id of m.contactsToClear)
        yield* cRepo.update(id, { hiddenListingIdsJson: null });
    });
    void runWrite(work).then((r) => {
      busy.current = false;
      if (!r.ok) return;
      M.forgetLocalHiddenListings(kv);
      const summary = `Moved ${m.moves.length} hidden listings into their own table`;
      const links = { contact: [...m.contactsToClear] };
      emitInspector({
        channel: "evolu.migration",
        tag: "HiddenListingsMovedToTable",
        summary,
        links,
        payload: { moves: m.moves },
      });
    });
  }, [cRepo, hRepo, hyd, kv, rows]);
};

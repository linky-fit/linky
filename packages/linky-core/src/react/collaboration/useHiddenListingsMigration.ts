// Migration bridge; removal gate in linky-core/src/react/migrations/AGENTS.md
import {
  hiddenListingIdFor,
  type ContactRecord,
  type ContactsRepository,
  type HiddenListingsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import { getInspectorEmissionEnabled } from "../../inspector/inspector";
import { reportInspectorRows } from "../../inspector/inspector";
import { runWrite } from "../../lib/storeWrite";
import type { KeyValuePort } from "../../platform/ports";
import {
  forgetLocalHiddenListings,
  hiddenListingsToMove,
  readLocalHiddenListings,
  type HiddenListingsMigration,
} from "../../lib/hiddenListingsMigration";

const reportMoved = ({ moves, contactsToClear }: HiddenListingsMigration) => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "evolu.migration",
      tag: "HiddenListingsMovedToTable",
      summary: `Moved ${moves.length} hidden listings into their own table`,
      links: { contact: [...contactsToClear] },
      payload: { moves },
    },
  ]);
};

/** Moves the listings hidden on this device or on contact rows into `hiddenListing` once the contacts scope is complete, since a retired shard can still bring the removal of a hide; see `hiddenListingsMigration.ts`. */
export const useHiddenListingsMigration = ({
  contactRows,
  contactsRepository,
  hiddenListingsRepository,
  complete,
  stillComplete,
  kv,
}: {
  /** Read once the contacts scope was complete, when `complete` says so. */
  readonly contactRows: ReadonlyArray<ContactRecord>;
  readonly contactsRepository: Pick<ContactsRepository, "update">;
  readonly hiddenListingsRepository: Pick<
    HiddenListingsRepository,
    "insertIfAbsent"
  >;
  readonly complete: boolean;
  /** Asked before each write, as a new shard can appear between two and bring a newer change; the rest then waits for it. */
  readonly stillComplete: Effect.Effect<boolean>;
  /** Where releases before the table kept this device's hides. */
  readonly kv: KeyValuePort;
}): void => {
  const runningRef = React.useRef(false);
  React.useEffect(() => {
    if (!complete || runningRef.current) return;
    const migration = hiddenListingsToMove(
      readLocalHiddenListings(kv),
      contactRows,
    );
    if (migration.moves.length === 0 && migration.contactsToClear.length === 0)
      return;
    runningRef.current = true;
    const whileComplete = (write: Effect.Effect<unknown, unknown>) =>
      Effect.flatMap(stillComplete, (complete) =>
        complete ? write : Effect.fail("contacts are syncing again"),
      );
    void runWrite(
      Effect.gen(function* () {
        // A row another device already removed stays removed, so a listing shown again is not hidden back.
        for (const { author, listingId } of migration.moves)
          yield* whileComplete(
            hiddenListingsRepository.insertIfAbsent({
              id: hiddenListingIdFor(author, listingId),
              authorPubkey: author,
              listingId,
            }),
          );
        for (const id of migration.contactsToClear)
          yield* whileComplete(
            contactsRepository.update(id, { hiddenListingIdsJson: null }),
          );
      }),
    ).then((outcome) => {
      runningRef.current = false;
      if (!outcome.ok) return;
      forgetLocalHiddenListings(kv);
      reportMoved(migration);
    });
  }, [
    complete,
    contactRows,
    contactsRepository,
    hiddenListingsRepository,
    kv,
    stillComplete,
  ]);
};

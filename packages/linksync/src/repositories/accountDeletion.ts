import { createIdFromString } from "@evolu/common";
import { Effect } from "effect";
import { directConversationIdFor } from "../model/ids";
import type { Row } from "../core";
import type { LinkyDbSchema } from "../model/schema";
import type { LinkyStore } from "../model/store";
import type { LinkyScope } from "../model/scopes";
import { LinkySettings } from "../model/settings";
import { mergeCopies, mergeProofCopies, received } from "./wallet";
import type { TableOf } from "./tableRepository";

export const fazoleSupportContactId =
  createIdFromString<"Contact">("fazole/support");
export const fazoleSupportConversationId = directConversationIdFor(
  fazoleSupportContactId,
);

/** Inspect raw rows so a partly decoded proof or an unfamiliar operation blocks deletion too. */
export const hasPaymentRisk = (store: LinkyStore) =>
  Effect.gen(function* () {
    const [proofs, operations, transactions, recurring, messages, unknown] =
      yield* Effect.all([
        store.copies("cashu", "cashuProof"),
        store.copies("cashu", "cashuOperation"),
        store.rows("transactions", "transaction"),
        store.rows("contacts", "recurringPayment"),
        store.rows("messages", "message"),
        store.rows("unknownSenders", "unknownSenderMessage"),
      ]);
    return (
      mergeProofCopies(proofs).some((p) => p.state !== "spent") ||
      mergeCopies(operations, received).some(
        (o) =>
          !received(o) &&
          !["done", "failed", "paid", "unpaid", "returned"].includes(
            o.status ?? "",
          ),
      ) ||
      transactions.some((t) => t.status === "pending") ||
      recurring.length > 0 ||
      messages.some(
        (m) =>
          m.status === "pending" &&
          m.conversationId !== fazoleSupportConversationId,
      ) ||
      unknown.some((m) => m.status === "pending")
    );
  });

/** Remove visible Linky copies, keeping the terminal marker, shared financial history and Fazole support. */
export const deleteLinkyRows = (store: LinkyStore) =>
  Effect.gen(function* () {
    function clear<S extends LinkyScope, T extends TableOf<S>>(
      scope: S,
      table: T,
      keep?: (row: Row<LinkyDbSchema[T]>) => boolean,
    ) {
      return Effect.gen(function* () {
        for (const row of yield* store.rows(scope, table)) {
          if (keep?.(row)) continue;
          yield* store
            .remove(scope, table, row.id)
            .pipe(Effect.catchTag("RowNotFound", () => Effect.void));
        }
      });
    }
    yield* clear(
      "messages",
      "message",
      (m) => m.conversationId === fazoleSupportConversationId,
    );
    yield* clear(
      "messages",
      "reaction",
      (r) => r.conversationId === fazoleSupportConversationId,
    );
    yield* clear(
      "messages",
      "conversation",
      (c) => c.id === fazoleSupportConversationId,
    );
    yield* clear("messages", "groupMessage");
    yield* clear("unknownSenders", "unknownSenderMessage");
    yield* clear("contacts", "contact");
    yield* clear("contacts", "listing");
    yield* clear("contacts", "hiddenListing");
    yield* clear("contacts", "pinnedListing");
    yield* clear("contacts", "pinnedConversation");
    yield* clear("peerListings", "peerListings");
    yield* clear("identity", "nostrIdentity");
    yield* clear(
      "meta",
      "setting",
      (s) =>
        !s.key ||
        (!Object.hasOwn(LinkySettings, s.key) &&
          !s.key.startsWith("connectedApp/") &&
          !s.key.startsWith("contactReport/") &&
          !s.key.startsWith("inboxCursor/")) ||
        s.key === "linkyAccountDeleted" ||
        s.key === "legacyLaneChanges",
    );
  });

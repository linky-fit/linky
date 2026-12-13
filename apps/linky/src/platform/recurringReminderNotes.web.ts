import { Schema } from "effect";
import { inIdbStore } from "./browserStorage.web";

const DB = "linky.recurringReminderNotes";
const STORE = "notes";
const isNotes = Schema.is(Schema.Array(Schema.NullOr(Schema.String)));

export type RecurringReminderNotes = ReadonlyMap<
  number,
  ReadonlyArray<string | null>
>;

export const storeRecurringReminderNotes = (
  notes: RecurringReminderNotes,
): Promise<void> =>
  inIdbStore(DB, STORE, "readwrite", (s) => {
    s.clear();
    for (const [at, list] of notes) s.put(list, at);
    return () => undefined;
  });

export const readRecurringReminderNotes = async (
  notifyAtSec: number,
): Promise<ReadonlyArray<string | null> | null> => {
  const val: unknown = await inIdbStore(DB, STORE, "readonly", (s) => {
    const req = s.get(notifyAtSec);
    return () => req.result;
  });
  return isNotes(val) ? val : null;
};

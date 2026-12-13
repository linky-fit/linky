import { Effect } from "effect";
import { getUnknownErrorMessage } from "../utils/unknown";
export type WriteOutcome =
  | { ok: true; forNow?: true }
  | { ok: false; error: string };
export const NO_WRITE: Promise<WriteOutcome> = Promise.resolve({ ok: true });
export const FOR_NOW: Promise<WriteOutcome> = Promise.resolve({
  ok: true,
  forNow: true,
});
const failed = (e: unknown): WriteOutcome => ({
  ok: false,
  error: getUnknownErrorMessage(e, "write failed"),
});
export const runWrite = (
  write: Effect.Effect<void, unknown>,
): Promise<WriteOutcome> =>
  Effect.runPromise(
    Effect.match(write, {
      onSuccess: (): WriteOutcome => ({ ok: true }),
      onFailure: failed,
    }),
  ).catch(failed);
export const allWrites = (
  writes: ReadonlyArray<Promise<WriteOutcome>>,
): Promise<WriteOutcome> =>
  Promise.all(writes).then(
    (os) =>
      os.find((o) => !o.ok) ?? os.find((o) => o.ok && o.forNow) ?? { ok: true },
  );

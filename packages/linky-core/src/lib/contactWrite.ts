import type { ContactId } from "@linky-fit/linksync";
import type { Effect } from "effect";
import { reportAppLog } from "../inspector/appLog";
import { runWrite, type WriteOutcome } from "./storeWrite";

/** Runs a contact write and logs why it failed; the raw error is for the log, not for the user. */
export const runContactWrite = async (
  action: "delete" | "restore" | "save",
  id: ContactId,
  write: Effect.Effect<void, unknown>,
): Promise<WriteOutcome> => {
  const outcome = await runWrite(write);
  if (!outcome.ok)
    reportAppLog({
      tag: "contacts.writeFailed",
      summary: `Contact write failed: ${action}`,
      links: { contact: id },
      payload: { action, error: outcome.error },
    });
  return outcome;
};

// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { Result } from "effect";
import type { KeyValuePort } from "../platform/ports";
import type { ReceiveCashuToken } from "../state/linkshu/commands";
const LEGACY_KEY = "linky.lastAcceptedCashuToken.v1";
let drainInFlight = false;
export const drainLegacyAcceptedCashuToken = async (
  kv: KeyValuePort,
  receiveCashuToken: ReceiveCashuToken,
): Promise<void> => {
  if (drainInFlight) return;
  drainInFlight = true;
  try {
    const token = (kv.getItem(LEGACY_KEY) ?? "").trim();
    if (!token) return kv.removeItem(LEGACY_KEY);
    const out = await receiveCashuToken(token);
    if (
      !(
        Result.isFailure(out) &&
        (out.failure._tag === "MintUnreachable" ||
          out.failure._tag === "CounterLockTimeout")
      )
    )
      kv.removeItem(LEGACY_KEY);
  } catch {
    // Runtime shut down mid-receive: retry next launch.
  } finally {
    drainInFlight = false;
  }
};

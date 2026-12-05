import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";

/** A recovery seed is stored, so tokens can be restored from the mints. */
export const useCanRestoreTokens = (): boolean =>
  (sessionSecrets(useAtomValue(sessionAtom))?.slip39Seed ?? "").trim() !== "";

import { useState } from "react";
import type { SaltedIdResolution } from "../navigation/saltedId";

/**
 * Whether the item a screen showed left its list, as when the user removed
 * it there: the remover moves on, so the screen shows nothing rather than
 * leaving a second time.
 */
export const useGoneAfterFound = <A>(item: SaltedIdResolution<A>): boolean => {
  const [found, setFound] = useState(false);
  if (item._tag === "Found" && !found) setFound(true);
  return found && item._tag === "NotFound";
};

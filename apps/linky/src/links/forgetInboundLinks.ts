import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks } from "./systemLinks";

/**
 * Forgets every link waiting for the session, in memory and in the system's
 * cache, and takes none for the rest of this JS run: a committed sign-out or
 * identity switch restarts into another identity or account, which may wait
 * for running wallet work.
 */
export const forgetInboundLinks = (): void => {
  inboundLinks.close();
  forgetSystemLinks();
};

/** `restart`, which first clears a URL the system cached after `forgetInboundLinks`, so the next start reads none. */
export const restartForgettingLinks = (restart: () => void) => (): void => {
  if (inboundLinks.isClosed()) forgetSystemLinks();
  restart();
};

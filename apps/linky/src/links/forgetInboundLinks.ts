import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks } from "./systemLinks";

/** Forgets every link waiting for the session, in memory and in the system's cache, before a restart into another identity or account. */
export const forgetInboundLinks = (): void => {
  inboundLinks.drop();
  forgetSystemLinks();
};

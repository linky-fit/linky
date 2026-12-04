import type { SessionState } from "@linky-fit/linky-core/platform/session";

/** Phones have no service worker to hand the nsec to. */
export const mirrorPushNsec: (session: SessionState) => void = () => {};

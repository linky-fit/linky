import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";

/** A link waiting for a signed-in, hydrated session. */
export interface PendingInboundLink {
  readonly link: InboundLink;
  /** A web link's fragment, or a URL the system handed the app. */
  readonly source: "fragment" | "url";
  /** Puts the link back where the next start of the app finds it. */
  readonly carry?: (() => void) | undefined;
  /** Lets the platform forget the link once it was handled or dropped. */
  readonly release?: (() => void) | undefined;
}

/**
 * Links from outside the app, kept in memory only until a signed-in session
 * takes them. Like the Vite app's one pending link, a newer link replaces a
 * waiting one.
 */
export const createPendingLinkStore = () => {
  let pending: PendingInboundLink | null = null;
  const listeners = new Set<() => void>();
  return {
    offer: (entry: PendingInboundLink): void => {
      pending = entry;
      for (const listener of [...listeners]) listener();
    },
    /** The waiting link when `wanted` accepts it, gone from the store and released. */
    take: (
      wanted: (link: InboundLink) => boolean,
    ): PendingInboundLink | null => {
      const entry = pending;
      if (entry === null || !wanted(entry.link)) return null;
      pending = null;
      entry.release?.();
      return entry;
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Puts a waiting link back for the reload that finishes signing in. */
    carryAcrossReload: (): void => pending?.carry?.(),
    /** Forgets a waiting link, as signing out does. */
    drop: (): void => {
      pending?.release?.();
      pending = null;
    },
  };
};

export type PendingLinkStore = ReturnType<typeof createPendingLinkStore>;

/** The app's links from outside, read before the router starts and taken by the signed-in shell. */
export const inboundLinks = createPendingLinkStore();

import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";
import { sleep } from "@linky-fit/linky-core/utils/time";

/** How long a link's handling that has not settled holds back the next link. */
export const LINK_TURN_DEADLINE_MS = 30_000;

/** How long after its arrival an invoice link may open without a relay's answer. */
export const INVOICE_LINK_WAIT_MS = 3_000;

const isInvoiceLink = (link: InboundLink): boolean =>
  link._tag === "Destination" && link.destination.route === "lnInvoicePay";

const settled = () => {};

/** A link waiting until a signed-in session can open it. */
export interface PendingInboundLink {
  readonly link: InboundLink;
  /** A web link's fragment, a URL the system handed the app, or a notification its service worker handed the running page. */
  readonly source: "fragment" | "url" | "notification";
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
  let waitOver = false;
  let closed = false;
  let turns: Promise<void> = Promise.resolve();
  let lastOfKey = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    offer: (entry: PendingInboundLink): void => {
      if (closed) {
        entry.release?.();
        return;
      }
      pending = entry;
      waitOver = false;
      notify();
      if (!isInvoiceLink(entry.link)) return;
      setTimeout(() => {
        if (pending !== entry) return;
        waitOver = true;
        notify();
      }, INVOICE_LINK_WAIT_MS);
    },
    /** The waiting link when `wanted` accepts it, gone from the store and released; `waitOver` once an invoice link waited `INVOICE_LINK_WAIT_MS`. */
    take: (
      wanted: (link: InboundLink, waitOver: boolean) => boolean,
    ): PendingInboundLink | null => {
      const entry = pending;
      if (entry === null || !wanted(entry.link, waitOver)) return null;
      pending = null;
      entry.release?.();
      return entry;
    },
    /**
     * Runs a taken link's handling once every link taken before it was
     * handled, unless intake closed meanwhile: two handlings of one `nostr:`
     * link would otherwise both read the stored contacts before either saved
     * one. A handling that throws ends its turn; one still unsettled after
     * `LINK_TURN_DEADLINE_MS` stops holding back the next, except a handling
     * with the same `key` (an npub whose contact it may save), which waits for
     * it however long it takes.
     */
    handleInTurn: (handle: () => Promise<void>, key?: string): void => {
      const run = (): Promise<void> => {
        if (key === undefined) return handle();
        const handled = (lastOfKey.get(key) ?? Promise.resolve()).then(() =>
          closed ? undefined : handle(),
        );
        const done = handled.then(settled, settled);
        const keys = lastOfKey;
        keys.set(key, done);
        void done.then(() => {
          if (keys.get(key) === done) keys.delete(key);
        });
        return handled;
      };
      turns = turns
        .then(() =>
          closed
            ? undefined
            : Promise.race([run(), sleep(LINK_TURN_DEADLINE_MS)]),
        )
        .then(settled, settled);
    },
    /** Whether a link, one `wanted` accepts if given, waits for a signed-in session to take it. */
    waiting: (wanted: (link: InboundLink) => boolean = () => true): boolean =>
      pending !== null && wanted(pending.link),
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Puts a waiting link back for the reload that finishes signing in. */
    carryAcrossReload: (): void => pending?.carry?.(),
    /** Forgets a waiting link and releases every later one for the rest of this JS run, as a committed sign-out or identity switch needs. */
    close: (): void => {
      closed = true;
      pending?.release?.();
      pending = null;
    },
    isClosed: (): boolean => closed,
    /** Starts over empty and open, as a new JS run does. */
    reset: (): void => {
      closed = false;
      pending = null;
      turns = Promise.resolve();
      lastOfKey = new Map();
    },
  };
};

export type PendingLinkStore = ReturnType<typeof createPendingLinkStore>;

/** The app's links from outside, read before the router starts and taken by the signed-in shell. */
export const inboundLinks = createPendingLinkStore();

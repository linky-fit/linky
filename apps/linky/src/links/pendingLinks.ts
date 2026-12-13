import type { InboundLink } from "@linky-fit/linky-core/lib/inboundLink";
import { sleep } from "@linky-fit/linky-core/utils/time";

export const LINK_TURN_DEADLINE_MS = 30_000;
const settled = () => {};

export interface PendingInboundLink {
  readonly link: InboundLink;
  readonly source: "fragment" | "url" | "notification";
  readonly carry?: (() => void) | undefined;
  readonly release?: (() => void) | undefined;
}

export const createPendingLinkStore = () => {
  let pending: PendingInboundLink | null = null;
  let closed = false;
  let turns: Promise<void> = Promise.resolve();
  let lastOfKey = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  return {
    offer: (entry: PendingInboundLink): void => {
      if (closed) return void entry.release?.();
      pending = entry;
      for (const l of [...listeners]) l();
    },
    take: (
      wanted: (link: InboundLink) => boolean,
    ): PendingInboundLink | null => {
      const entry = pending;
      if (entry === null || !wanted(entry.link)) return null;
      pending = null;
      entry.release?.();
      return entry;
    },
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
    waiting: (): boolean => pending !== null,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    carryAcrossReload: (): void => pending?.carry?.(),
    close: (): void => {
      closed = true;
      pending?.release?.();
      pending = null;
    },
    isClosed: (): boolean => closed,
    reset: (): void => {
      closed = false;
      pending = null;
      turns = Promise.resolve();
      lastOfKey = new Map();
    },
  };
};

export type PendingLinkStore = ReturnType<typeof createPendingLinkStore>;
export const inboundLinks = createPendingLinkStore();

import {
  type InboundLink,
  readInboundUrl,
} from "@linky-fit/linky-core/lib/misc";
import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import { sleep } from "@linky-fit/linky-core/utils";
import { forgetSystemLinks } from "./systemLinks";
const DEADLINE_MS = 30_000;
const noop = () => {};
export interface PendingInboundLink {
  readonly link: InboundLink;
  readonly source: "fragment" | "url" | "notification";
  readonly carry?: (() => void) | undefined;
  readonly release?: (() => void) | undefined;
}
let pending: PendingInboundLink | null = null;
let closed = false;
let turns: Promise<void> = Promise.resolve();
let lastOfKey = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
export const inboundLinks = {
  offer: (entry: PendingInboundLink): void => {
    if (closed) return void entry.release?.();
    pending = entry;
    for (const l of [...listeners]) l();
  },
  take: (wanted: (link: InboundLink) => boolean): PendingInboundLink | null => {
    const entry = pending;
    if (!entry || !wanted(entry.link)) return null;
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
      const done = handled.then(noop, noop);
      const keys = lastOfKey;
      keys.set(key, done);
      void done.then(() => {
        if (keys.get(key) === done) keys.delete(key);
      });
      return handled;
    };
    turns = turns
      .then(() =>
        closed ? undefined : Promise.race([run(), sleep(DEADLINE_MS)]),
      )
      .then(noop, noop);
  },
  waiting: (): boolean => pending !== null,
  subscribe: (l: () => void): (() => void) => (
    listeners.add(l),
    () => void listeners.delete(l)
  ),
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
export const FORGET_CACHED_LINK_STORAGE_KEY = "linky.forgetCachedLink";
export const forgetInboundLinks = (): void => (
  inboundLinks.close(),
  forgetSystemLinks()
);
export const forgetCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "trySetItem">,
  npub: string,
): boolean => kv.trySetItem(FORGET_CACHED_LINK_STORAGE_KEY, npub);
export const keepCachedLinkAtNextStart = (
  kv: Pick<KeyValuePort, "removeItem">,
): void => kv.removeItem(FORGET_CACHED_LINK_STORAGE_KEY);
export const discardLinkCachedBeforeSignOut = (pending: boolean): void => {
  if (pending) forgetSystemLinks();
};
export const discardLinkCachedBeforeSwitch = (
  kv: Pick<KeyValuePort, "getItem" | "removeItem">,
  activeNpub: string | null,
): void => {
  const npub = kv.getItem(FORGET_CACHED_LINK_STORAGE_KEY);
  if (npub === null || activeNpub === null) return;
  if (npub === activeNpub) forgetSystemLinks();
  keepCachedLinkAtNextStart(kv);
};
const HAS_SCHEME = /^\s*[a-z][a-z0-9+.-]*:/i;
const isDevClientLaunch = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "exp+linky:" && hostname === "expo-development-client";
  } catch {
    return false;
  }
};
export const systemPathRedirect =
  (isDev: boolean) =>
  ({
    path,
    initial,
  }: {
    readonly path: string;
    readonly initial: boolean;
  }): string | null =>
    isDev && isDevClientLaunch(path)
      ? path
      : !HAS_SCHEME.test(path) && readInboundUrl(path) === null
        ? path
        : initial
          ? "/"
          : null;

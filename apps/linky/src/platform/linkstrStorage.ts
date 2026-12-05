import type { StringStorage } from "@linky-fit/linkstr";

/**
 * Where the linkstr runtime keeps its outbox and inbox cursor: localStorage
 * itself, as in the Vite app, so a write the browser refuses fails the send
 * instead of passing for queued.
 */
export const linkstrStorage: StringStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

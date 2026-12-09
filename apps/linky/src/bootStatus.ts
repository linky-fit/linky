import { diag } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { useSyncExternalStore } from "react";
import type { Booted } from "./boot";

/** Why the web build's device storage needs the user's decision before boot goes on. */
export type StorageIssue = "unavailable" | "stalled";

/** What the root layout shows while the app starts. */
export type BootStatus =
  | { readonly _tag: "Booting" }
  /** The browser cannot keep app data or does not answer; the user may go on without it. */
  | {
      readonly _tag: "StorageIssue";
      readonly issue: StorageIssue;
      readonly continueTemporarily: () => void;
    }
  /** Evolu moves an Evolu 7 database in, which a reload would roll back. */
  | { readonly _tag: "MovingData" }
  /** Another tab, or another build in one, holds the database. */
  | { readonly _tag: "OtherTab" }
  | { readonly _tag: "Failed"; readonly error: unknown }
  | { readonly _tag: "Booted"; readonly booted: Booted };

let status: BootStatus = { _tag: "Booting" };
const listeners = new Set<() => void>();

export const bootStatus = (): BootStatus => status;

export const setBootStatus = (next: BootStatus): void => {
  diag("boot.status", { status: next._tag });
  status = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useBootStatus = (): BootStatus =>
  useSyncExternalStore(subscribe, bootStatus, bootStatus);

import { diag } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { useSyncExternalStore } from "react";
import type { Booted } from "./boot";

export type StorageIssue = "unavailable" | "stalled";

export type BootStatus =
  | { readonly _tag: "Booting" }
  | {
      readonly _tag: "StorageIssue";
      readonly issue: StorageIssue;
      readonly continueTemporarily: () => void;
    }
  | { readonly _tag: "MovingData" }
  | { readonly _tag: "OtherTab" }
  | { readonly _tag: "Failed"; readonly error: unknown }
  | { readonly _tag: "Booted"; readonly booted: Booted };

let status: BootStatus = { _tag: "Booting" };
const listeners = new Set<() => void>();

export const bootStatus = (): BootStatus => status;
export const setBootStatus = (next: BootStatus): void => {
  diag("boot.status", { status: next._tag });
  status = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useBootStatus = (): BootStatus =>
  useSyncExternalStore(subscribe, bootStatus, bootStatus);

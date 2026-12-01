import type { OperationStatus } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useEffect } from "react";
import { appConfig } from "../platform/config";

/** A persisted melt and how many proofs it still holds. */
export interface E2eMelt {
  readonly status: OperationStatus;
  readonly heldProofs: number;
}

/** What the Playwright suite reads through `window.__linkyE2E` from the Expo web build. */
export interface LinkyExpoE2eHooks {
  /** How often the signed-in shell has mounted on this page load. */
  readonly shellMounts: () => number;
  /** The wallet's melts, as last read. */
  readonly melts: () => ReadonlyArray<E2eMelt>;
  /** The signed-in identity's npub, as last read. */
  readonly npub: () => string | null;
}

declare global {
  interface Window {
    __linkyE2E?: LinkyExpoE2eHooks;
  }
}

let shellMounts = 0;
let melts: ReadonlyArray<E2eMelt> = [];
let npub: string | null = null;

if (appConfig.isE2e)
  window.__linkyE2E = {
    shellMounts: () => shellMounts,
    melts: () => melts,
    npub: () => npub,
  };

export const useShellMountCount = (): void =>
  useEffect(() => {
    if (appConfig.isE2e) shellMounts += 1;
  }, []);

const useMeltsObserver = (): void => {
  const { operations, unspentProofs } = useWalletInventory();
  useEffect(() => {
    melts = operations
      .filter(({ kind }) => kind === "melt")
      .map(({ id, status }) => ({
        status,
        heldProofs: unspentProofs.filter(
          (proof) => proof.state === "held" && proof.operationId === id,
        ).length,
      }));
  }, [operations, unspentProofs]);
};

export const useE2eMelts: () => void = appConfig.isE2e
  ? useMeltsObserver
  : () => {};

const useNpubObserver = (): void => {
  const current = useAtomValue(currentNpubAtom);
  useEffect(() => {
    npub = current;
  }, [current]);
};

export const useE2eNpub: () => void = appConfig.isE2e
  ? useNpubObserver
  : () => {};

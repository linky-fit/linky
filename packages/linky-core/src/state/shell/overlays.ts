import { Atom } from "effect/reactivity";

/** The full-screen profile card, opened by flipping the phone top-down. */
export const profileShareOverlayOpenAtom = Atom.keepAlive(Atom.make(false));

/** Text waiting in the share options sheet, shown where no share sheet exists. */
export const shareOptionsTextAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

export interface LocalOverlayDismissEntry {
  readonly id: symbol;
  readonly dismiss: () => void;
}

/** LIFO stack of route-local sheets/modals so Android Back closes the topmost one first. */
export const localOverlayDismissStackAtom = Atom.keepAlive(
  Atom.make<readonly LocalOverlayDismissEntry[]>([]),
);

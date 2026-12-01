import { Atom } from "effect/reactivity";

/** The open new-contact form's way to add a scanned npub, which looks up its profile first. */
export interface ContactScanTarget {
  readonly add: (identifier: string) => Promise<void>;
}

/** Set while the new-contact form is open, as the Vite app passes its form's add to the scanner there. */
export const contactScanTargetAtom = Atom.keepAlive(
  Atom.make<ContactScanTarget | null>(null),
);

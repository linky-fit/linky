import { Atom } from "effect/reactivity";

export interface ContactScanTarget {
  readonly add: (identifier: string) => Promise<void>;
}

export const contactScanTargetAtom = Atom.keepAlive(
  Atom.make<ContactScanTarget | null>(null),
);

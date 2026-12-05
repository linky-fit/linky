import { useAtomSet } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

/**
 * The sats the open topup invoice was asked for, set by the amount screen
 * before it opens the invoice; null after a restart, so the invoice screen
 * then returns to the amount entry. A paid topup clears the flow's own
 * amount at once, which can be before the invoice screen first renders.
 */
export const topupInvoiceRequestAtom = Atom.keepAlive(
  Atom.make<number | null>(null),
);

/** Forgets the request once the user leaves the invoice screen's route. */
export const useForgetTopupInvoiceRequestOffRoute = (routeKind: string) => {
  const setRequest = useAtomSet(topupInvoiceRequestAtom);
  useEffect(() => {
    if (routeKind !== "topupInvoice") setRequest(null);
  }, [routeKind, setRequest]);
};

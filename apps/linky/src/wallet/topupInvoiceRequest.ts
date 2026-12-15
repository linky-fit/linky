import {
  activeTopupAtom,
  isChoosingTopupMint,
} from "@linky-fit/linky-core/state/wallet/topup";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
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

/** Keep the open QR while choosing a mint, unless the request is paid. */
export const useForgetTopupInvoiceRequestOffRoute = (routeKind: string) => {
  const active = useAtomValue(activeTopupAtom);
  const setRequest = useAtomSet(topupInvoiceRequestAtom);
  useEffect(() => {
    if (active && isChoosingTopupMint(routeKind)) return;
    if (routeKind !== "topupInvoice") setRequest(null);
  }, [active, routeKind, setRequest]);
};

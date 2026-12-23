import { expect, it } from "vitest";
import { makeTestAppRegistry } from "../../testing/appRegistry";
import { paidOverlayAtom, paidOverlayCommandsAtom } from "./paidOverlay";

it("closes only the sending overlay of the payment that ended", () => {
  const registry = makeTestAppRegistry();
  const { dismissPaymentSending, showPaymentSending } = registry.get(
    paidOverlayCommandsAtom,
  );
  const refused = showPaymentSending({ direction: "out", amountSat: 1 });
  const paying = showPaymentSending({ direction: "out", amountSat: 2 });

  dismissPaymentSending(refused);
  expect(registry.get(paidOverlayAtom)?.details?.amountSat).toBe(2);
  dismissPaymentSending(paying);
  expect(registry.get(paidOverlayAtom)).toBeNull();
});

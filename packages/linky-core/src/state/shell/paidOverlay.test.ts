import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeTestAppRegistry } from "../../testing/appRegistry";
import { paidOverlayAtom, paidOverlayCommandsAtom } from "./paidOverlay";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => {
  const registry = makeTestAppRegistry();
  const commands = registry.get(paidOverlayCommandsAtom);
  const send = (amountSat: number) =>
    commands.showPaymentSending({ direction: "out", amountSat });
  const shownAmount = () => registry.get(paidOverlayAtom)?.details?.amountSat;
  return { commands, send, shownAmount };
};

it.each([
  ["earlier", 0, 2],
  ["later", 1, 1],
])(
  "keeps showing the payment going out when the %s one is refused",
  (_order, refused, left) => {
    const { commands, send, shownAmount } = setup();
    const ids = [send(1), send(2)];
    commands.dismissPaymentSending(ids[refused] ?? 0);
    expect(shownAmount()).toBe(left);
    commands.dismissPaymentSending(ids[1 - refused] ?? 0);
    expect(shownAmount()).toBeUndefined();
  },
);

it("returns to a payment still going out after another's confirmation", () => {
  const { commands, send, shownAmount } = setup();
  const first = send(1);
  commands.dismissPaymentSending(send(2));
  commands.showPaid("Sent", { direction: "out", amountSat: 2 });
  expect(shownAmount()).toBe(2);
  vi.advanceTimersByTime(2_000);
  expect(shownAmount()).toBe(1);
  commands.dismissPaymentSending(first);
  expect(shownAmount()).toBeUndefined();
});

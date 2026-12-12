import type {
  PaidOverlayDetails,
  PaidOverlayPhase,
} from "../../lib/paidOverlay";
import { keep, keepRead } from "../platform";
export interface PaidOverlay {
  readonly id: number;
  readonly details: PaidOverlayDetails | null;
  readonly phase: PaidOverlayPhase;
  readonly title: string | null;
}
const PAID_OVERLAY_DURATION_MS = 2000;
export const paidOverlayAtom = keep<PaidOverlay | null>(null);
export const paidOverlayCommandsAtom = keepRead((get) => {
  const { registry } = get;
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  get.addFinalizer(clearTimer);
  return {
    showPaymentSending: (details: PaidOverlayDetails) => {
      clearTimer();
      registry.set(paidOverlayAtom, {
        id: ++nextId,
        details,
        phase: "sending",
        title: null,
      });
    },
    dismissPaymentSending: () =>
      registry.update(paidOverlayAtom, (cur) =>
        cur?.phase === "sending" ? null : cur,
      ),
    dismissPaid: () => {
      if (registry.get(paidOverlayAtom)?.phase !== "done") return;
      clearTimer();
      registry.set(paidOverlayAtom, null);
    },
    showPaid: (title: string, details: PaidOverlayDetails | null) => {
      clearTimer();
      const cur = registry.get(paidOverlayAtom);
      const id = cur?.phase === "sending" ? cur.id : ++nextId;
      registry.set(paidOverlayAtom, { id, details, phase: "done", title });
      timer = setTimeout(() => {
        registry.set(paidOverlayAtom, null);
        timer = null;
      }, PAID_OVERLAY_DURATION_MS);
    },
  };
});

import { Atom, type AtomRegistry } from "effect/reactivity";
import type {
  PaidOverlayDetails,
  PaidOverlayPhase,
} from "../../lib/paidOverlay";

export interface PaidOverlay {
  readonly id: number;
  readonly details: PaidOverlayDetails | null;
  readonly phase: PaidOverlayPhase;
  readonly title: string | null;
}

export interface PaidOverlayCommands {
  /** Opens the overlay in the `sending` phase as soon as a payment starts; returns its id. */
  readonly showPaymentSending: (details: PaidOverlayDetails) => number;
  /** Closes the `sending` overlay `sendingId` when its payment ends; another payment still going out stays on screen. */
  readonly dismissPaymentSending: (sendingId: number) => void;
  /** Turns the overlay into the `done` confirmation, which closes itself. */
  readonly showPaid: (
    title: string,
    details: PaidOverlayDetails | null,
  ) => void;
  /** Closes a `done` confirmation before its time runs out; a `sending` one stays. */
  readonly dismissPaid: () => void;
}

const PAID_OVERLAY_DURATION_MS = 2000;

/** The paid overlay on screen, or null. */
export const paidOverlayAtom = Atom.keepAlive(
  Atom.make<PaidOverlay | null>(null),
);

const makePaidOverlayCommands = (
  registry: AtomRegistry.AtomRegistry,
): PaidOverlayCommands & { readonly clearTimer: () => void } => {
  let nextId = 0;
  // Payments still going out, newest last; the banner falls back to one of them.
  let sending: ReadonlyArray<PaidOverlay> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    clearTimer,
    showPaymentSending: (details) => {
      clearTimer();
      const overlay: PaidOverlay = {
        id: ++nextId,
        details,
        phase: "sending",
        title: null,
      };
      sending = [...sending, overlay];
      registry.set(paidOverlayAtom, overlay);
      return overlay.id;
    },
    dismissPaymentSending: (sendingId) => {
      sending = sending.filter(({ id }) => id !== sendingId);
      registry.update(paidOverlayAtom, (current) =>
        current?.phase === "sending" ? (sending.at(-1) ?? null) : current,
      );
    },
    dismissPaid: () => {
      if (registry.get(paidOverlayAtom)?.phase !== "done") return;
      clearTimer();
      registry.set(paidOverlayAtom, sending.at(-1) ?? null);
    },
    showPaid: (title, details) => {
      clearTimer();
      const current = registry.get(paidOverlayAtom);
      const id = current?.phase === "sending" ? current.id : ++nextId;
      registry.set(paidOverlayAtom, { id, details, phase: "done", title });
      timer = setTimeout(() => {
        registry.set(paidOverlayAtom, sending.at(-1) ?? null);
        timer = null;
      }, PAID_OVERLAY_DURATION_MS);
    },
  };
};

export const paidOverlayCommandsAtom = Atom.keepAlive(
  Atom.readable((get): PaidOverlayCommands => {
    const commands = makePaidOverlayCommands(get.registry);
    get.addFinalizer(commands.clearTimer);
    return commands;
  }),
);

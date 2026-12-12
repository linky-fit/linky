import * as ORS from "./observedReadState";
type View = {
  readonly messages: ReadonlyArray<ORS.ObservedMessage>;
  readonly observedIds: ReadonlySet<string>;
  readonly sinceSec: number;
};
const DELAYS = [2_000, 5_000, 15_000] as const;
export const makeSeenReceiptSender = (deps: {
  readonly confirmed: () => ReadonlyArray<ORS.SeenWindow>;
  readonly record: (w: ORS.SeenWindow) => void;
  readonly send: (wNow: () => ORS.SeenWindow | null) => Promise<boolean>;
  readonly schedule: (retry: () => void, ms: number) => () => void;
}) => {
  let view: View | null = null;
  let sending = false;
  let fails = 0;
  let cancel: (() => void) | null = null;
  const wNow = (): ORS.SeenWindow | null => {
    if (!view) return null;
    const up = ORS.seenReceiptUpTo(
      view.messages,
      view.observedIds,
      view.sinceSec,
      deps.confirmed(),
    );
    return up === null ? null : { sinceSec: view.sinceSec, seenUpToSec: up };
  };
  const trySend = () => {
    if (sending || !wNow()) return;
    cancel?.();
    cancel = null;
    sending = true;
    let asked = false;
    let pub: ORS.SeenWindow | null = null;
    void deps
      .send(() => {
        asked = true;
        return (pub = wNow());
      })
      .then((ok) => {
        sending = false;
        if (ok && pub) {
          fails = 0;
          deps.record(pub);
        } else if (!asked || pub) {
          const d = DELAYS[(fails += 1) - 1];
          if (view && d !== undefined)
            cancel = deps.schedule(() => {
              cancel = null;
              trySend();
            }, d);
          return;
        }
        trySend();
      });
  };
  return {
    update: (next: View | null) => {
      view = next;
      if (view) return trySend();
      cancel?.();
      cancel = null;
    },
  };
};

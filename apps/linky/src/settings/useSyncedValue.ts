import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useCallback, useState } from "react";

/**
 * A control over a synced value: `undefined` while the stored value is still
 * loading, then the user's last choice until its write lands, so two quick
 * presses end where the control shows. A stored write is already in what the
 * store reads; a refused one shows its error and the stored value again.
 */
export const useSyncedValue = <A>(
  stored: A | undefined,
  write: (value: A) => Promise<WriteOutcome>,
): readonly [A | undefined, (value: A) => void] => {
  const pushToast = usePushToast();
  const [pending, setPending] = useState<{ readonly value: A } | null>(null);
  const set = useCallback(
    (value: A) => {
      const choice = { value };
      setPending(choice);
      void write(value).then((outcome) => {
        setPending((current) => (current === choice ? null : current));
        if (!outcome.ok) pushToast(outcome.error);
      });
    },
    [pushToast, write],
  );
  return [stored === undefined ? undefined : (pending?.value ?? stored), set];
};

import type { TokenTransfer } from "@linky-fit/linkshu";
import { useEffect, useRef } from "react";
import { isInterruptedReceive } from "../../lib/cashuTransfers";
import { extractCashuTokenFromText as extract } from "../../lib/tokenText";
import type { LocalNostrMessage } from "../../types/appTypes";
import { useLatest } from "../useLatest";
import type { SaveCashuFromTextOptions } from "./useSaveCashuFromText";

export const useInterruptedReceiveRecovery = (p: {
  cashuTransfers: readonly TokenTransfer[];
  messages: readonly LocalNostrMessage[];
  ready: boolean;
  saveCashuFromText: (t: string, o?: SaveCashuFromTextOptions) => Promise<void>;
}) => {
  const ref = useLatest(p);
  const ran = useRef(false);
  useEffect(() => {
    if (!p.ready || ran.current) return;
    ran.current = true;
    const { cashuTransfers, messages, saveCashuFromText } = ref.current;
    const carried = new Set(
      messages.flatMap((m) =>
        m.direction === "in" ? [extract(m.content)] : [],
      ),
    );
    for (const t of cashuTransfers)
      if (isInterruptedReceive(t) && !carried.has(t.tokenText))
        void saveCashuFromText(t.tokenText, { automatic: true });
  }, [p.ready, ref]);
};

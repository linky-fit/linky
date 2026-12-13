import { useEffect, useMemo, useState } from "react";
import type { ContactRowLike as Row } from "../../types/appTypes";
import { nowSeconds } from "../../utils/time";

type OffersOf = (now: number) => {
  contactIds: ReadonlySet<string>;
  nextExpiryAtSec: number | null;
};
type Vis = { conversations: Row[]; others: Row[]; pinned: Row[] };
export const useVisibleContactSections = (offersOf: OffersOf, v: Vis) => {
  const [now, setNow] = useState(nowSeconds);
  const { contactIds: ids, nextExpiryAtSec: next } = useMemo(
    () => offersOf(now),
    [offersOf, now],
  );
  useEffect(() => {
    if (next === null) return;
    const ms = Math.max(0, next * 1_000 - Date.now() + 25);
    const id = setTimeout(() => setNow(nowSeconds()), ms);
    return () => clearTimeout(id);
  }, [next]);
  return useMemo(() => {
    const isP = (c: Row) =>
      c.isUnknownContact !== true && ids.has((c.id ?? "").trim());
    const all = [...v.pinned, ...v.conversations, ...v.others];
    const [conversations, others, pinned] = [
      v.conversations.filter((c) => !isP(c)),
      v.others.filter((c) => !isP(c)),
      v.pinned.filter((c) => !isP(c)),
    ];
    return { conversations, others, pinned, proxyPayments: all.filter(isP) };
  }, [ids, v]);
};

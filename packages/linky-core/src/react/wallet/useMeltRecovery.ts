import type { StoredOperation } from "@linky-fit/linkshu";
import type * as LS from "@linky-fit/linksync";
import { Effect } from "effect";
import type { Translate } from "../../i18n/index";
import * as MR from "../../lib/meltRecovery";
import type { ResumePendingCashuMelts } from "../../state/linkshu/commands";
import * as R from "./useResumeOnLaunchAndOnline";

export interface UseMeltRecoveryParams {
  online: boolean;
  operations: ReadonlyArray<StoredOperation>;
  pushToast: (m: string) => void;
  records: ReadonlyArray<LS.TransactionRecord>;
  resumePendingCashuMelts: ResumePendingCashuMelts | null;
  subscribeReconnect: R.SubscribeReconnect;
  t: Translate;
  transactions: Pick<LS.TransactionsRepository, "update">;
  visible: boolean;
}
const report = MR.reportMeltHistoryResolved;
export const useMeltRecovery = (p: UseMeltRecoveryParams) => {
  const { operations: ops, records: recs, t } = p;
  const closed = ops.flatMap((o) => MR.settledMeltOfOperation(o) ?? []);
  const pend = ops.filter((o) => o.kind === "melt" && o.status === "pending");
  const isStale = (r: LS.TransactionRecord) =>
    r.status === "pending" &&
    closed.some((m) => MR.isPendingTransactionOf(r, m));
  const ids = [
    ...pend.map((o) => o.id),
    ...recs.filter(isStale).map((r) => r.id),
  ];
  const key = ids.sort().join(",");
  R.useResumedPoll(
    p.resumePendingCashuMelts,
    async (resume) => {
      const res = await resume().catch((e: unknown) =>
        console.warn("[linky][melt] resumePending failed", e),
      );
      if (!res) return;
      const fromRes = res.flatMap((r) => MR.settledMeltOfResult(r) ?? []);
      const settled = [...fromRes, ...closed];
      for (const r of recs) {
        if (r.status !== "pending") continue;
        const m = settled.find((s) => MR.isPendingTransactionOf(r, s));
        if (!m) continue;
        try {
          await Effect.runPromise(p.transactions.update(r.id, m.patch));
          const { quoteId, patch } = m;
          report({ quoteId, status: patch.status, transactionId: r.id });
        } catch (e) {
          console.warn("[linky][melt] history update failed", e);
        }
      }
      for (const { patch } of fromRes) {
        const msg =
          patch.status === "ok" ? "payPendingPaid" : "payPendingFailed";
        p.pushToast(t(msg));
      }
    },
    p.subscribeReconnect,
    key !== "" && p.visible && p.online,
    (t0) => (Date.now() - t0 < 60_000 ? 3_000 : 30_000),
    key,
  );
};

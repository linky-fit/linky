import { reportAppLog } from "../../inspector/appLog";
import type { ResumeDeferredCashuReceives } from "../../state/linkshu/commands";
import type { RunQueuedTask } from "../../state/wallet/opQueue";
import * as UI from "./paymentUi";
import * as R from "./useResumeOnLaunchAndOnline";

export const useDeferredReceiveRetry = (
  p: UI.ReceiveUiParams & {
    deferredCount: number;
    runQueued: RunQueuedTask;
    onlineReady: boolean;
    resumeDeferredCashuReceives: ResumeDeferredCashuReceives | null;
    subscribeReconnect: R.SubscribeReconnect;
  },
) =>
  R.useResumedPoll(
    p.onlineReady ? p.resumeDeferredCashuReceives : null,
    async (resume) => {
      try {
        const res = await p.runQueued(resume, { background: true });
        const recs = res.flatMap((x) => x.receipt ?? []);
        for (const r of recs) UI.recordReceive(p, r);
        const sats = recs.filter((r) => r.unit === "sat");
        const sum = sats.reduce((a, r) => a + r.amount, 0);
        if (sats.length) UI.showPaid(p, sum, "paidReceived", { dir: "in" });
      } catch (e) {
        const error = UI.getUnknownErrorMessage(e, "resumeDeferred failed");
        reportAppLog({
          tag: "receive.resumeDeferredRejected",
          summary: "A retry of tokens kept for their mint stopped early",
          payload: { error },
        });
      }
    },
    p.subscribeReconnect,
    p.deferredCount > 0,
    (_, n) => Math.min(30_000 * 2 ** n, 600_000),
  );

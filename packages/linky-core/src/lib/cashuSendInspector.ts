import {
  getInspectorEmissionEnabled,
  reportInspectorRows,
} from "../inspector/inspector";
export const reportCashuSendForgotten = (args: {
  mint: string;
  reason: "message-published" | "payment-request-posted";
  operationId: string;
}): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag: "send.forgotten",
      summary: `pending send closed — ${args.reason}`,
      links: { operation: args.operationId },
      context: { mint: args.mint },
      payload: args,
    },
  ]);
};

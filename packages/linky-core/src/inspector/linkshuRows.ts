import type { LinkshuInspectorEvent } from "@linky-fit/linkshu";
import { isRecord } from "../utils/unknown";
import type { InspectorRow } from "./inspector";

const short = (id: string): string =>
  id.length > 9 ? `${id.slice(0, 8)}…` : id;

const errorTag = (error: unknown): string | null =>
  isRecord(error) && typeof error._tag === "string" ? error._tag : null;

const scanForLinkIds = (
  value: unknown,
  depth: number,
  out: { operation: Set<string>; quote: Set<string>; proof: Set<string> },
): void => {
  if (depth > 3) return;
  if (Array.isArray(value)) {
    for (const entry of value) scanForLinkIds(entry, depth + 1, out);
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key === "proofIds" && Array.isArray(entry)) {
      for (const id of entry) if (typeof id === "string") out.proof.add(id);
    } else if (typeof entry === "string" && entry.length > 0) {
      if (key === "operationId") out.operation.add(entry);
      else if (
        key === "quoteId" ||
        key === "meltQuoteId" ||
        key === "mintQuoteId"
      ) {
        out.quote.add(entry);
      }
    } else {
      scanForLinkIds(entry, depth + 1, out);
    }
  }
};

const operationLinks = (params: unknown, result: unknown) => {
  const found = {
    operation: new Set<string>(),
    quote: new Set<string>(),
    proof: new Set<string>(),
  };
  scanForLinkIds(params, 0, found);
  scanForLinkIds(result, 0, found);
  return {
    ...(found.operation.size > 0 ? { operation: [...found.operation] } : {}),
    ...(found.quote.size > 0 ? { quote: [...found.quote] } : {}),
    ...(found.proof.size > 0 ? { proof: [...found.proof] } : {}),
  };
};

export const linkshuEventToRow = (
  event: LinkshuInspectorEvent,
  at: number,
): InspectorRow => {
  const make = (
    tag: string,
    summary: string,
    links: InspectorRow["links"],
    context?: Record<string, string>,
  ): InspectorRow => ({
    at,
    channel: "cashu",
    tag,
    summary,
    links,
    ...(context === undefined ? {} : { context }),
    payload: event,
  });

  switch (event._tag) {
    case "OperationSucceeded":
      return make(
        event.name,
        event.name,
        operationLinks(event.params, event.result),
      );
    case "OperationFailed": {
      const reason = errorTag(event.error);
      return make(
        event.name,
        `${event.name} — failed${reason === null ? "" : `: ${reason}`}`,
        operationLinks(event.params, event.error),
      );
    }
    case "ProofsChanged":
      return make(
        event._tag,
        `${event.count} proofs · ${event.amount} sat ${event.from ?? "(new)"} → ${event.to} (${event.reason})`,
        event.operationId === null ? {} : { operation: event.operationId },
        { mint: event.mint },
      );
    case "OperationChanged":
      return make(
        event._tag,
        `${event.kind} ${short(event.operationId)} ${event.from ?? "(new)"} → ${event.to} (${event.reason})`,
        { operation: event.operationId },
      );
    case "CounterAdvanced":
      return make(
        event._tag,
        `counter ${event.keysetId} ${event.from} → ${event.to} (${event.reason})`,
        { keyset: event.keysetId },
        { mint: event.mint, unit: event.unit },
      );
    case "QuoteStateChanged":
      return make(
        event._tag,
        `${event.flow} quote ${short(event.quoteId)} → ${event.state}${event.via === "subscription" ? " (websocket)" : ""}`,
        { quote: event.quoteId },
        { mint: event.mint },
      );
    case "LightningFeeProbed":
      return make(
        event._tag,
        `${event.mint} melt fee_reserve ${event.feeReserve} sat on ${event.amount} sat (${event.percent.toFixed(2)} %)`,
        { meltQuote: event.meltQuoteId, mintQuote: event.mintQuoteId },
        { mint: event.mint, probeMint: event.probeMint },
      );
  }
};

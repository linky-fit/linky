import {
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { expect, it } from "vitest";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { extractCashuTokenFromText } from "../../lib/tokenText";
import { buildCashuToken } from "../../testing/cashuToken";
import type { LocalNostrMessage } from "../../types/appTypes";
import { tokenSourcesOf } from "./tokenSources";

const incoming = (contactId: string, content: string): LocalNostrMessage => ({
  contactId,
  content,
  createdAtSec: 1,
  direction: "in",
  id: contactId,
  pubkey: "pubkey",
  rumorId: null,
  wrapId: "wrap",
});

const requestPayment = (requestId: string, memo?: string) =>
  encodePaymentRequestPayload({
    id: PaymentRequestId.make(requestId),
    ...(memo ? { memo } : {}),
    mint: "https://mint.example",
    unit: "sat",
    proofs: [
      {
        id: "009a1f293253e41e",
        amount: 8,
        secret: "secret",
        C: "02" + "ab".repeat(32),
      },
    ],
  });

const sourceOf = (...payloads: readonly [string, ...string[]]) =>
  tokenSourcesOf(payloads.map((payload) => incoming("alice", payload))).get(
    createCashuTokenId(extractCashuTokenFromText(payloads[0]) ?? ""),
  );

it("reads a payment request payment's sender, request id and memo off its message", () => {
  expect(sourceOf(requestPayment("request-1", "Tickets"))).toEqual({
    contactId: "alice",
    note: "Tickets",
    requestId: "request-1",
  });
});

it("names no request or note for a token sent for two requests", () => {
  expect(
    sourceOf(
      requestPayment("request-1"),
      requestPayment("request-2", "Tickets"),
    ),
  ).toEqual({ contactId: "alice", note: null, requestId: null });
});

it.each([
  ["another request", requestPayment("request-2", "Dinner")],
  ["plain text", "never mind"],
])("keeps what a message paid after an edit to %s", (_, content) => {
  const original = requestPayment("request-1", "Tickets");
  const token = extractCashuTokenFromText(original) ?? "";
  expect(
    tokenSourcesOf([
      { ...incoming("alice", content), originalContent: original },
    ]).get(createCashuTokenId(token)),
  ).toEqual({ contactId: "alice", note: "Tickets", requestId: "request-1" });
});

it("names no sender for a token several contacts sent", () => {
  const tokenText = buildCashuToken();
  const sources = tokenSourcesOf(
    ["alice", "bob", "alice"].map((id) => incoming(id, tokenText)),
  );
  expect(sources.get(createCashuTokenId(tokenText))?.contactId).toBeNull();
});

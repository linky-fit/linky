import type { PayableLightningInvoice } from "@linky-fit/linkshu";
import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import type { PendingOwnAddressClaim } from "../state/contacts/ownAddressClaim";
import type { LightningInvoicePayment } from "../state/wallet/walletCommands";
import { nowSeconds } from "./time";
import { getUnknownErrorMessage } from "./unknown";
import { asNonEmptyString, asRecord } from "./validation";

export const OWN_LIGHTNING_ADDRESS_DOMAIN = "linky.fit";
const USERNAME_RE = /^(?!npub1)[a-z0-9]+$/i;
const USERNAME_TAKEN = "This username is already taken";
const USERNAME_ALREADY_SET = "Username already set";
const FINAL_CLAIM_MESSAGES = new Set([
  USERNAME_TAKEN,
  "Invalid payment token",
  "Forbidden!",
]);

type OwnLightningUsernameValidationIssue =
  | "empty"
  | "invalid_format"
  | "too_short";

export interface OwnLightningClaimAvailableResult {
  invoice: PayableLightningInvoice;
  kind: "available";
  lightningAddress: string;
  paymentToken: string;
  username: string;
}

export interface OwnLightningAddressInputCandidate {
  issue: OwnLightningUsernameValidationIssue | null;
  lightningAddress: string;
  username: string;
}

type OwnLightningClaimPreviewResult =
  | OwnLightningClaimAvailableResult
  | { kind: "already_set"; message: string }
  | { kind: "error"; message: string }
  | { kind: "invalid"; issue: OwnLightningUsernameValidationIssue }
  | { kind: "taken"; message: string };

type OwnLightningClaimFinalizeResult =
  | { kind: "already_set" }
  | { kind: "error"; message: string }
  | { kind: "success" }
  | { kind: "unpaid"; message: string };

export interface Nip98AuthHeaderFactory {
  (
    url: string,
    method: string,
    payload?: Record<string, string>,
  ): Promise<string>;
}

const fetchJsonBounded = async (
  url: string,
  init: RequestInit,
): Promise<{
  readonly response: Response;
  readonly root: Record<string, unknown> | null;
}> => {
  const controller = new AbortController();
  const outer = init.signal;
  const abort = () => controller.abort();
  outer?.addEventListener("abort", abort);
  const timer = setTimeout(abort, 15_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let root: Record<string, unknown> | null = null;
    try {
      root = asRecord(await response.json());
    } catch {
      root = null;
    }
    return { response, root };
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  }
};

const putUsername = async (args: {
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  payload: Record<string, string>;
  serverBaseUrl: string;
  signal?: AbortSignal;
}) => {
  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info/username`;
  const auth = await args.makeNip98AuthHeader(url, "PUT", args.payload);
  const init: RequestInit = {
    body: JSON.stringify(args.payload),
    headers: { Authorization: auth, "Content-Type": "application/json" },
    method: "PUT",
    ...(args.signal ? { signal: args.signal } : {}),
  };
  return fetchJsonBounded(url, init);
};

export const normalizeOwnLightningUsername = (value: string): string =>
  value.trim().toLowerCase();

export const getOwnLightningUsernameValidationIssue = (
  value: string,
): OwnLightningUsernameValidationIssue | null => {
  const username = normalizeOwnLightningUsername(value);
  if (!username) return "empty";
  if (username.length < 3) return "too_short";
  return USERNAME_RE.test(username) ? null : "invalid_format";
};

export const getOwnLightningAddressFromUsername = (value: string): string => {
  const username = normalizeOwnLightningUsername(value);
  return username ? `${username}@${OWN_LIGHTNING_ADDRESS_DOMAIN}` : "";
};

export const getOwnLightningAddressInputCandidate = (
  value: string,
): OwnLightningAddressInputCandidate | null => {
  const input = value.trim();
  if (!input) return null;
  const atIndex = input.indexOf("@");
  let rawUsername = input;
  if (atIndex >= 0) {
    if (atIndex !== input.lastIndexOf("@")) return null;
    if (
      input
        .slice(atIndex + 1)
        .trim()
        .toLowerCase() !== OWN_LIGHTNING_ADDRESS_DOMAIN
    ) {
      return null;
    }
    rawUsername = input.slice(0, atIndex);
  }
  const username = normalizeOwnLightningUsername(rawUsername);
  return {
    issue: getOwnLightningUsernameValidationIssue(username),
    lightningAddress: getOwnLightningAddressFromUsername(username),
    username,
  };
};

export const requestOwnLightningAddressClaimPreview = async (args: {
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  serverBaseUrl: string;
  signal?: AbortSignal;
  username: string;
}): Promise<OwnLightningClaimPreviewResult> => {
  const username = normalizeOwnLightningUsername(args.username);
  const issue = getOwnLightningUsernameValidationIssue(username);
  if (issue) return { kind: "invalid", issue };

  try {
    const { response, root } = await putUsername({
      ...args,
      payload: { username },
    });
    const message =
      asNonEmptyString(root?.message) ?? `HTTP ${response.status}`;

    if (response.status === 402 || message === "Payment required") {
      const data = asRecord(root?.data);
      const paymentToken = asNonEmptyString(data?.paymentToken);
      const paymentRequest = asNonEmptyString(data?.paymentRequest);
      if (!paymentToken || !paymentRequest) return { kind: "error", message };
      const invoice = getPayableLightningInvoice(paymentRequest);
      if (!invoice || invoice.expiresAtSec <= nowSeconds()) {
        return { kind: "error", message: "Invalid or expired payment invoice" };
      }
      return {
        invoice,
        kind: "available",
        lightningAddress: getOwnLightningAddressFromUsername(username),
        paymentToken,
        username,
      };
    }
    if (message === USERNAME_TAKEN) return { kind: "taken", message };
    if (message === USERNAME_ALREADY_SET)
      return { kind: "already_set", message };
    if (message === "Invalid username") {
      return { kind: "invalid", issue: "invalid_format" };
    }
    return { kind: "error", message };
  } catch (error) {
    return {
      kind: "error",
      message: getUnknownErrorMessage(error, "Username check failed"),
    };
  }
};

export const finalizeOwnLightningAddressClaim = async (args: {
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  paymentToken: string;
  serverBaseUrl: string;
  username: string;
}): Promise<OwnLightningClaimFinalizeResult> => {
  const username = normalizeOwnLightningUsername(args.username);
  const paymentToken = args.paymentToken.trim();
  if (getOwnLightningUsernameValidationIssue(username) || !paymentToken) {
    return { kind: "error", message: "Missing claim data" };
  }

  try {
    const { response, root } = await putUsername({
      ...args,
      payload: { paymentToken, username },
    });
    const message =
      asNonEmptyString(root?.message) ?? `HTTP ${response.status}`;
    if (response.ok && root?.error === false) return { kind: "success" };
    if (message === USERNAME_ALREADY_SET) return { kind: "already_set" };
    if (response.status === 402 || message === "Invoice unpaid...") {
      return { kind: "unpaid", message };
    }
    return { kind: "error", message };
  } catch (error) {
    return {
      kind: "error",
      message: getUnknownErrorMessage(error, "Username claim failed"),
    };
  }
};

export const isInvoiceCertainlyUnpaid = (
  melts: ReadonlyArray<{ readonly status: string }>,
): boolean =>
  !melts.some(({ status }) => status === "paid" || status === "pending");

export const isInvoicePaid = (
  melts: ReadonlyArray<{ readonly status: string }>,
): boolean => melts.some(({ status }) => status === "paid");

export const fetchOwnNpubCashUsername = async (args: {
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  serverBaseUrl: string;
}): Promise<string | null | undefined> => {
  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info`;
  try {
    const { response, root } = await fetchJsonBounded(url, {
      headers: { Authorization: await args.makeNip98AuthHeader(url, "GET") },
    });
    if (!response.ok || root === null || !("username" in root))
      return undefined;
    return root.username === null
      ? null
      : asNonEmptyString(root.username)?.toLowerCase();
  } catch {
    return undefined;
  }
};

export type OwnAddressClaimStep =
  | { readonly kind: "keep"; readonly claim: PendingOwnAddressClaim }
  | { readonly kind: "done" }
  | { readonly kind: "lost"; readonly reason: string };

export interface OwnAddressClaimDeps {
  readonly makeNip98AuthHeader: Nip98AuthHeaderFactory;
  readonly serverBaseUrl: string;
  readonly walletPaid: (invoice: string) => Promise<boolean>;
  readonly ensureProfileNames: (lightningAddress: string) => Promise<boolean>;
}

const claimRefusal = async (
  claim: PendingOwnAddressClaim & { readonly phase: "claiming" },
  deps: OwnAddressClaimDeps,
): Promise<string | null | undefined> => {
  const reply = await finalizeOwnLightningAddressClaim({
    makeNip98AuthHeader: deps.makeNip98AuthHeader,
    paymentToken: claim.paymentToken,
    serverBaseUrl: deps.serverBaseUrl,
    username: claim.username,
  });
  if (reply.kind === "success") return null;
  if (reply.kind === "already_set") {
    const own = await fetchOwnNpubCashUsername(deps);
    if (own === undefined) return undefined;
    return own === claim.username ? null : USERNAME_ALREADY_SET;
  }
  return reply.kind === "error" && FINAL_CLAIM_MESSAGES.has(reply.message)
    ? reply.message
    : undefined;
};

export const advanceOwnAddressClaim = async (
  claim: PendingOwnAddressClaim,
  deps: OwnAddressClaimDeps,
): Promise<OwnAddressClaimStep> => {
  if (claim.phase === "claiming") {
    const refusal = await claimRefusal(claim, deps);
    if (refusal === undefined) return { kind: "keep", claim };
    if (refusal !== null) {
      return (await deps.walletPaid(claim.invoice))
        ? { kind: "lost", reason: refusal }
        : { kind: "keep", claim: { ...claim, refusal } };
    }
  }
  const named: PendingOwnAddressClaim = {
    phase: "named",
    username: claim.username,
    lightningAddress: claim.lightningAddress,
  };
  return (await deps.ensureProfileNames(claim.lightningAddress))
    ? { kind: "done" }
    : { kind: "keep", claim: named };
};

export const purchaseOwnLightningAddressClaim = async (args: {
  availableBalanceSat: number;
  isStillOffered: () => boolean;
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  payLightningInvoiceWithCashu: (
    invoice: string,
  ) => Promise<LightningInvoicePayment>;
  preview: OwnLightningClaimAvailableResult;
  rememberClaim: (claim: PendingOwnAddressClaim | null) => boolean;
  serverBaseUrl: string;
}): Promise<
  | { readonly kind: "started" | "cancelled" }
  | {
      readonly kind: "refused";
      readonly reason:
        | "checkFailed"
        | "alreadySet"
        | "invoice"
        | "balance"
        | "storage";
    }
> => {
  const { paymentToken, username, lightningAddress } = args.preview;
  const invoice = getPayableLightningInvoice(args.preview.invoice.invoice);
  if (
    !invoice ||
    invoice.expiresAtSec <= nowSeconds() ||
    invoice.amountSat !== args.preview.invoice.amountSat
  ) {
    return { kind: "refused", reason: "invoice" };
  }
  if (
    !Number.isFinite(args.availableBalanceSat) ||
    invoice.amountSat > args.availableBalanceSat
  ) {
    return { kind: "refused", reason: "balance" };
  }
  const own = await fetchOwnNpubCashUsername(args);
  if (own === undefined) return { kind: "refused", reason: "checkFailed" };
  if (!args.isStillOffered()) return { kind: "cancelled" };
  if (own === username) {
    return args.rememberClaim({ phase: "named", username, lightningAddress })
      ? { kind: "started" }
      : { kind: "refused", reason: "storage" };
  }
  if (own !== null) return { kind: "refused", reason: "alreadySet" };
  if (
    !args.rememberClaim({
      phase: "claiming",
      username,
      lightningAddress,
      paymentToken,
      invoice: invoice.invoice,
    })
  ) {
    return { kind: "refused", reason: "storage" };
  }
  const payment = await args
    .payLightningInvoiceWithCashu(invoice.invoice)
    .catch((): LightningInvoicePayment => "unknown");
  if (payment !== "notSent") return { kind: "started" };
  args.rememberClaim(null);
  return { kind: "cancelled" };
};

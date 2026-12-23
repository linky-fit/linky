import type { PayableLightningInvoice } from "@linky-fit/linkshu";
import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import { getUnknownErrorMessage } from "./unknown";
import { asNonEmptyString, asRecord } from "./validation";
import { nowSeconds } from "./time";
import type { PendingOwnAddressClaim } from "../state/contacts/ownAddressClaim";
import type { LightningInvoicePayment } from "../state/wallet/walletCommands";

export const OWN_LIGHTNING_ADDRESS_DOMAIN = "linky.fit";
const OWN_LIGHTNING_USERNAME_MIN_LENGTH = 3;

const OWN_LIGHTNING_USERNAME_RE = /^(?!npub1)[a-z0-9]+$/i;
const USERNAME_TAKEN_MESSAGE = "This username is already taken";
const USERNAME_ALREADY_SET_MESSAGE = "Username already set";
const USERNAME_INVALID_MESSAGE = "Invalid username";
const PAYMENT_REQUIRED_MESSAGE = "Payment required";
const INVOICE_UNPAID_MESSAGE = "Invoice unpaid...";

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
  /** `failure` is a fixed text or an HTTP status, never what the service or a thrown error said. */
  | { kind: "error"; failure: string }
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

const parseResponseJson = async (
  response: Response,
): Promise<Record<string, unknown> | null> => {
  try {
    return asRecord(await response.json());
  } catch {
    return null;
  }
};

const getResponseMessage = (
  root: Record<string, unknown> | null,
  fallback: string,
): string => asNonEmptyString(root?.message) ?? fallback;

export const normalizeOwnLightningUsername = (value: string): string => {
  return value.trim().toLowerCase();
};

export const getOwnLightningUsernameValidationIssue = (
  value: string,
): OwnLightningUsernameValidationIssue | null => {
  const username = normalizeOwnLightningUsername(value);
  if (!username) return "empty";
  if (username.length < OWN_LIGHTNING_USERNAME_MIN_LENGTH) return "too_short";
  if (!OWN_LIGHTNING_USERNAME_RE.test(username)) return "invalid_format";
  return null;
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
  if (atIndex < 0) {
    const username = normalizeOwnLightningUsername(input);
    return {
      issue: getOwnLightningUsernameValidationIssue(username),
      lightningAddress: getOwnLightningAddressFromUsername(username),
      username,
    };
  }

  if (atIndex !== input.lastIndexOf("@")) return null;

  const domain = input
    .slice(atIndex + 1)
    .trim()
    .toLowerCase();
  if (domain !== OWN_LIGHTNING_ADDRESS_DOMAIN) return null;

  const username = normalizeOwnLightningUsername(input.slice(0, atIndex));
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

  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info/username`;
  const payload = { username };

  try {
    const auth = await args.makeNip98AuthHeader(url, "PUT", payload);
    const requestInit: RequestInit = {
      body: JSON.stringify(payload),
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
      },
      method: "PUT",
    };
    if (args.signal) {
      requestInit.signal = args.signal;
    }
    const { response, root: json } = await fetchJsonBounded(url, requestInit);
    const message = getResponseMessage(json, `HTTP ${response.status}`);

    if (response.status === 402 || message === PAYMENT_REQUIRED_MESSAGE) {
      const data = asRecord(json?.data);
      const paymentToken = asNonEmptyString(data?.paymentToken);
      const paymentRequest = asNonEmptyString(data?.paymentRequest);
      if (!paymentToken || !paymentRequest) {
        return { kind: "error", failure: `HTTP ${response.status}` };
      }

      const invoice = getPayableLightningInvoice(paymentRequest);
      if (!invoice || invoice.expiresAtSec <= nowSeconds()) {
        return { kind: "error", failure: "invalid invoice" };
      }

      return {
        invoice,
        kind: "available",
        lightningAddress: getOwnLightningAddressFromUsername(username),
        paymentToken,
        username,
      };
    }

    if (message === USERNAME_TAKEN_MESSAGE) {
      return { kind: "taken", message };
    }

    if (message === USERNAME_ALREADY_SET_MESSAGE) {
      return { kind: "already_set", message };
    }

    if (message === USERNAME_INVALID_MESSAGE) {
      return { kind: "invalid", issue: "invalid_format" };
    }

    return { kind: "error", failure: `HTTP ${response.status}` };
  } catch {
    return { kind: "error", failure: "no answer" };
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
  const issue = getOwnLightningUsernameValidationIssue(username);
  if (issue || !paymentToken) {
    return { kind: "error", message: "Missing claim data" };
  }

  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info/username`;
  const payload = { paymentToken, username };

  try {
    const auth = await args.makeNip98AuthHeader(url, "PUT", payload);
    const { response, root } = await fetchJsonBounded(url, {
      body: JSON.stringify(payload),
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
      },
      method: "PUT",
    });
    const message = getResponseMessage(root, `HTTP ${response.status}`);

    if (response.ok && root?.error === false) {
      return { kind: "success" };
    }

    if (message === USERNAME_ALREADY_SET_MESSAGE) {
      return { kind: "already_set" };
    }

    if (response.status === 402 || message === INVOICE_UNPAID_MESSAGE) {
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

// Messages after which npub.cash will never set the name for this payment token.
const FINAL_CLAIM_MESSAGES = new Set([
  USERNAME_TAKEN_MESSAGE,
  "Invalid payment token",
  "Forbidden!",
]);

/** Whether the wallet's melt records leave the invoice certainly unpaid: none of them paid, none still pending. */
export const isInvoiceCertainlyUnpaid = (
  melts: ReadonlyArray<{ readonly status: string }>,
): boolean =>
  !melts.some(({ status }) => status === "paid" || status === "pending");

/** Whether the wallet's own melt records show the invoice paid; anything else is not known to be paid. */
export const isInvoicePaid = (
  melts: ReadonlyArray<{ readonly status: string }>,
): boolean => melts.some(({ status }) => status === "paid");

/** The username npub.cash has set for the signed identity; null for none, undefined when it did not answer. */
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
    if (root.username === null) return null;
    return asNonEmptyString(root.username)?.toLowerCase();
  } catch {
    return undefined;
  }
};

/** What one pass over a pending claim leaves. */
export type OwnAddressClaimStep =
  /** Not settled: store `claim` (it may have moved on) and try again later. */
  | { readonly kind: "keep"; readonly claim: PendingOwnAddressClaim }
  /** The profile names the address. */
  | { readonly kind: "done" }
  /** Paid, and npub.cash will never set the name for it. */
  | { readonly kind: "lost"; readonly reason: string };

export interface OwnAddressClaimDeps {
  readonly makeNip98AuthHeader: Nip98AuthHeaderFactory;
  readonly serverBaseUrl: string;
  /** Whether the wallet's records show the invoice paid. */
  readonly walletPaid: (invoice: string) => Promise<boolean>;
  /** Puts the address into the newest known profile; false when that could not be read or saved. */
  readonly ensureProfileNames: (lightningAddress: string) => Promise<boolean>;
}

/**
 * One pass of the claim state machine. A claim leaves it only once the
 * profile names the address, or as lost when npub.cash refused it for good
 * and the wallet's records show it paid. A refusal not known to be paid is
 * kept with its reason. The payment token never expires and npub.cash
 * answers it the same way each time, so any pass may be cut off and run
 * again without paying twice.
 */
export const advanceOwnAddressClaim = async (
  claim: PendingOwnAddressClaim,
  deps: OwnAddressClaimDeps,
): Promise<OwnAddressClaimStep> => {
  if (claim.phase === "claiming") {
    const refusal = await claimRefusal(claim, deps);
    if (refusal === undefined) return { kind: "keep", claim };
    if (refusal !== null)
      return (await deps.walletPaid(claim.invoice))
        ? { kind: "lost", reason: refusal }
        : { kind: "keep", claim: { ...claim, refusal } };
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

/** npub.cash's answer to a claim: null once the name is set, its final refusal, or undefined while not settled. */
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
    return own === claim.username ? null : USERNAME_ALREADY_SET_MESSAGE;
  }
  return reply.kind === "error" && FINAL_CLAIM_MESSAGES.has(reply.message)
    ? reply.message
    : undefined;
};

/**
 * Starts buying an offered username: refuses what may not be paid, stores
 * the claim, then pays. What follows is the claim driver's
 * (`advanceOwnAddressClaim`). An identity that already has this name gets
 * the claim as `named` without paying; one with another name gets nothing.
 * The claim is forgotten only when the wallet refused the payment before
 * any melt began.
 */
export const purchaseOwnLightningAddressClaim = async (args: {
  availableBalanceSat: number;
  /** Whether the user still wants this offer; read right before storing and paying. */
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
  )
    return { kind: "refused", reason: "invoice" };
  if (
    !Number.isFinite(args.availableBalanceSat) ||
    invoice.amountSat > args.availableBalanceSat
  )
    return { kind: "refused", reason: "balance" };
  const own = await fetchOwnNpubCashUsername(args);
  if (own === undefined) return { kind: "refused", reason: "checkFailed" };
  if (!args.isStillOffered()) return { kind: "cancelled" };
  if (own === username) {
    // An earlier purchase of this name succeeded; only the profile is left.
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
  )
    return { kind: "refused", reason: "storage" };
  const payment = await args
    .payLightningInvoiceWithCashu(invoice.invoice)
    .catch((): LightningInvoicePayment => "unknown");
  if (payment !== "notSent") return { kind: "started" };
  args.rememberClaim(null);
  return { kind: "cancelled" };
};

const REQUEST_DEADLINE_MS = 15_000;

/** `fetch` and its JSON body within one deadline, so no request can hold the claim lock; `root` is null for a body that is not a JSON object. */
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
  const timer = setTimeout(abort, REQUEST_DEADLINE_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return { response, root: await parseResponseJson(response) };
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  }
};

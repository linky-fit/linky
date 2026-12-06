import type { PayableLightningInvoice } from "@linky-fit/linkshu";
import { getPayableLightningInvoice } from "@linky-fit/linkshu";
import { getUnknownErrorMessage } from "./unknown";
import { asNonEmptyString, asRecord } from "./validation";
import { nowSeconds, sleep } from "./time";
import type { PendingOwnAddressClaim } from "../state/contacts/ownAddressClaim";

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
    const response = await fetch(url, {
      ...requestInit,
    });
    const json = await parseResponseJson(response);
    const message = getResponseMessage(json, `HTTP ${response.status}`);

    if (response.status === 402 || message === PAYMENT_REQUIRED_MESSAGE) {
      const root = asRecord(json);
      const data = asRecord(root?.data);
      const paymentToken = asNonEmptyString(data?.paymentToken);
      const paymentRequest = asNonEmptyString(data?.paymentRequest);
      if (!paymentToken || !paymentRequest) {
        return { kind: "error", message };
      }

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

    if (message === USERNAME_TAKEN_MESSAGE) {
      return { kind: "taken", message };
    }

    if (message === USERNAME_ALREADY_SET_MESSAGE) {
      return { kind: "already_set", message };
    }

    if (message === USERNAME_INVALID_MESSAGE) {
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
  const issue = getOwnLightningUsernameValidationIssue(username);
  if (issue || !paymentToken) {
    return { kind: "error", message: "Missing claim data" };
  }

  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info/username`;
  const payload = { paymentToken, username };

  try {
    const auth = await args.makeNip98AuthHeader(url, "PUT", payload);
    const response = await fetch(url, {
      body: JSON.stringify(payload),
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
      },
      method: "PUT",
    });
    const json = await parseResponseJson(response);
    const root = asRecord(json);
    const message = getResponseMessage(json, `HTTP ${response.status}`);

    if (response.ok && root?.error !== true) {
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

const CLAIM_CONFIRM_RETRY_DELAY_MS = 1_000;
const CLAIM_CONFIRM_RETRY_LIMIT = 5;
// npub.cash only mints the fee once its invoice is paid; a melt still unsettled this long after the invoice expired never paid it.
const UNPAID_GIVE_UP_AFTER_EXPIRY_SEC = 24 * 60 * 60;
// Messages after which npub.cash will never set the name for this payment token.
const FINAL_CLAIM_MESSAGES = new Set([
  USERNAME_TAKEN_MESSAGE,
  "Invalid payment token",
  "Forbidden!",
]);

/** What a purchase or a resume leaves: done, worth another try later, or over for good. */
export type OwnLightningClaimOutcome =
  | { readonly kind: "claimed" }
  | { readonly kind: "pending"; readonly claim: PendingOwnAddressClaim }
  | {
      readonly kind: "failed";
      /** False when npub.cash never saw the invoice paid, so nothing was spent. */
      readonly paid: boolean;
      readonly message: string;
    };

/** The username npub.cash has set for the signed identity; null for none, undefined when it did not answer. */
export const fetchOwnNpubCashUsername = async (args: {
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  serverBaseUrl: string;
}): Promise<string | null | undefined> => {
  const url = `${args.serverBaseUrl.replace(/\/+$/, "")}/api/v1/info`;
  try {
    const response = await fetch(url, {
      headers: { Authorization: await args.makeNip98AuthHeader(url, "GET") },
    });
    if (!response.ok) return undefined;
    const root = await parseResponseJson(response);
    if (root === null) return undefined;
    return asNonEmptyString(root.username)?.toLowerCase() ?? null;
  } catch {
    return undefined;
  }
};

/**
 * Sets a paid claim's name at npub.cash and saves it into the profile. The
 * payment token never expires and npub.cash answers it the same way every
 * time, so this can run again after any interruption without paying again.
 * "Username already set" means this identity has a name: the claim succeeded
 * only when that name is the claimed one.
 */
export const completeOwnLightningAddressClaim = async (args: {
  claim: PendingOwnAddressClaim;
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  saveClaimedLightningAddress: (lightningAddress: string) => Promise<boolean>;
  serverBaseUrl: string;
}): Promise<OwnLightningClaimOutcome> => {
  const { claim } = args;
  const saved = async (): Promise<OwnLightningClaimOutcome> =>
    (await args.saveClaimedLightningAddress(claim.lightningAddress))
      ? { kind: "claimed" }
      : { kind: "pending", claim: { ...claim, claimed: true } };
  if (claim.claimed) return saved();

  for (let attempt = 1; ; attempt += 1) {
    const result = await finalizeOwnLightningAddressClaim({
      makeNip98AuthHeader: args.makeNip98AuthHeader,
      paymentToken: claim.paymentToken,
      serverBaseUrl: args.serverBaseUrl,
      username: claim.username,
    });
    switch (result.kind) {
      case "success":
        return saved();
      case "already_set": {
        const own = await fetchOwnNpubCashUsername(args);
        if (own === claim.username) return saved();
        return own === undefined
          ? { kind: "pending", claim }
          : {
              kind: "failed",
              paid: true,
              message: USERNAME_ALREADY_SET_MESSAGE,
            };
      }
      case "unpaid":
        if (attempt < CLAIM_CONFIRM_RETRY_LIMIT) {
          await sleep(CLAIM_CONFIRM_RETRY_DELAY_MS);
          continue;
        }
        return nowSeconds() >
          claim.invoiceExpiresAtSec + UNPAID_GIVE_UP_AFTER_EXPIRY_SEC
          ? { kind: "failed", paid: false, message: INVOICE_UNPAID_MESSAGE }
          : { kind: "pending", claim };
      case "error":
        return FINAL_CLAIM_MESSAGES.has(result.message)
          ? { kind: "failed", paid: true, message: result.message }
          : { kind: "pending", claim };
    }
  }
};

/**
 * Pays an offered username and claims it. The claim is handed to
 * `rememberClaim` before the melt starts and is resumable from then on;
 * `rememberClaim` refusing the write stops the purchase unpaid.
 */
export const purchaseOwnLightningAddressClaim = async (args: {
  availableBalanceSat: number;
  makeNip98AuthHeader: Nip98AuthHeaderFactory;
  payLightningInvoiceWithCashu: (invoice: string) => Promise<boolean>;
  preview: OwnLightningClaimAvailableResult;
  rememberClaim: (claim: PendingOwnAddressClaim | null) => boolean;
  saveClaimedLightningAddress: (lightningAddress: string) => Promise<boolean>;
  serverBaseUrl: string;
}): Promise<
  | OwnLightningClaimOutcome
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly message: string }
> => {
  const { paymentToken, username, lightningAddress } = args.preview;
  const invoice = getPayableLightningInvoice(args.preview.invoice.invoice);
  if (
    !invoice ||
    invoice.expiresAtSec <= nowSeconds() ||
    invoice.amountSat !== args.preview.invoice.amountSat
  ) {
    return { kind: "error", message: "Invalid or expired payment invoice" };
  }
  if (
    !Number.isFinite(args.availableBalanceSat) ||
    invoice.amountSat > args.availableBalanceSat
  ) {
    return { kind: "error", message: "Insufficient balance" };
  }
  const claim: PendingOwnAddressClaim = {
    username,
    lightningAddress,
    paymentToken,
    invoiceExpiresAtSec: invoice.expiresAtSec,
    claimed: false,
  };
  if (!args.rememberClaim(claim))
    return { kind: "error", message: "Device storage refused the claim" };
  // false means the melt never left or the mint refused it: nothing was paid.
  if (!(await args.payLightningInvoiceWithCashu(invoice.invoice))) {
    args.rememberClaim(null);
    return { kind: "cancelled" };
  }
  const outcome = await completeOwnLightningAddressClaim({
    claim,
    makeNip98AuthHeader: args.makeNip98AuthHeader,
    saveClaimedLightningAddress: args.saveClaimedLightningAddress,
    serverBaseUrl: args.serverBaseUrl,
  });
  args.rememberClaim(outcome.kind === "pending" ? outcome.claim : null);
  return outcome;
};

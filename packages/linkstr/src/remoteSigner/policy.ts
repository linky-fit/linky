import { LINKAUTH_KIND } from "@linky-fit/linkauth/signer";
import { HTTP_AUTH_KIND } from "../httpAuth/codec";
import { DEVICE_AUTHORIZATION_KIND } from "../nostrConnect/codec";
import type { SignerRequest } from "./domain";

/** The NIP-46 permission that covers a request, such as `sign_event:1`. */
export const signerPermission = (request: SignerRequest): string =>
  request.method === "sign_event"
    ? `sign_event:${request.template.kind}`
    : request.method;

/**
 * Notes, reposts, reactions, comments and relay authentication: what every
 * client signs all the time, often within a few seconds or not at all.
 */
export const BASIC_SIGNER_PERMISSIONS: ReadonlyArray<string> = [
  1, 6, 7, 16, 1111, 22242,
].map((kind) => `sign_event:${kind}`);

/**
 * Profile, relay lists and nutzap info: one bad event redirects the user's
 * payments or messages. A deletion can name any of them.
 */
const ASKED_EVERY_TIME: ReadonlyArray<string> = [0, 5, 10002, 10019, 10050].map(
  (kind) => `sign_event:${kind}`,
);

/** Whether the user may allow a permission for good. */
export const isRememberableSignerPermission = (permission: string): boolean =>
  !ASKED_EVERY_TIME.includes(permission);

/**
 * Grants everything the user may allow for good. It sits beside the single
 * permissions, so they still hold once it is removed.
 */
export const ALL_SIGNER_PERMISSIONS = "*";

/** Whether what the user allowed for good answers a request without asking. */
export const isSignerPermissionGranted = (
  granted: ReadonlyArray<string>,
  permission: string,
): boolean =>
  isRememberableSignerPermission(permission) &&
  (granted.includes(permission) || granted.includes(ALL_SIGNER_PERMISSIONS));

/**
 * Kinds never signed for a connected client: HTTP credentials open the user's
 * own services, and the two login kinds have an approval of their own.
 */
const REFUSED_KINDS: ReadonlyArray<number> = [
  HTTP_AUTH_KIND,
  LINKAUTH_KIND,
  DEVICE_AUTHORIZATION_KIND,
];

/** Why a request is refused whatever the user allowed; null when it may be granted. */
export const signerRefusal = (request: SignerRequest): string | null =>
  request.method === "sign_event" &&
  REFUSED_KINDS.includes(request.template.kind)
    ? `kind ${request.template.kind} is not allowed`
    : null;

/**
 * What makes decrypted text spendable, also escaped inside a rumor: a token
 * (base64 of a JSON or CBOR map, in either alphabet), proofs as JSON, or the
 * key of a NIP-60 wallet.
 */
const ECASH =
  /cashu(?:ae|b[opquv])[\w+/\\-]{19}|\bproofs\\*"\s*:|\bprivkey\\*"\s*,/i;

/**
 * Whoever reads such text can spend it. NIP-04 is not authenticated, so an app
 * can garble a message to slip a token past this.
 */
export const carriesEcash = (plaintext: string): boolean =>
  ECASH.test(plaintext);

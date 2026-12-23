import {
  type OperationId,
  type ProofId,
  extractTokenText,
  parseTokenText,
  parseMintUrl,
} from "@linky-fit/linkshu";
import { Option, Schema } from "effect";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import {
  readClaimInbox,
  removeFromClaimInbox,
} from "../../utils/npubCashClaimInbox";
import { platformAtom } from "../platform";
import { allowTestMintsAtom, liveSettingAtom } from "../session/settings";
import { defaultMintAtom } from "./defaultMint";
import { isMintDeleted, mintInfoRowsAtom } from "./mintInfo";
import { ownerStorageAtom } from "./ownerStorage";

// The review screen and the wallet must agree on the issuer, including its path.
export const issuerUrl = (raw: string): string | null => {
  const mint = parseMintUrl(raw);
  if (!mint) return null;
  const url = new URL(mint);
  const canonical = normalizeMintUrl(mint);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    canonical !== (url.origin + url.pathname).replace(/\/+$/, "")
  )
    return null;
  return canonical;
};

export const isPublicMint = (mint: string) => {
  const { hostname, protocol } = new URL(mint);
  return (
    protocol === "https:" &&
    /\.[a-z][a-z0-9-]+$/i.test(hostname) &&
    !hostname.endsWith(".local") &&
    !hostname.endsWith(".localhost")
  );
};

const trustSetting = Atom.keepAlive(liveSettingAtom("trustedMints"));
const requestSetting = Atom.keepAlive(liveSettingAtom("acceptedMints"));

export const mintTrustLoadedAtom = Atom.readable(
  (get) =>
    AsyncResult.isSuccess(get(trustSetting)) &&
    AsyncResult.isSuccess(get(requestSetting)),
);

export const trustedMintsAtom = Atom.readable((get) => {
  const chosen = get(defaultMintAtom);
  const trusted = Option.getOrNull(AsyncResult.value(get(trustSetting)));
  const accepted = Option.getOrNull(AsyncResult.value(get(requestSetting)));
  const rows = get(mintInfoRowsAtom);
  const allowTest = get(allowTestMintsAtom);
  const mints = new Set<string>();
  if (chosen) mints.add(chosen);
  for (const raw of [...(trusted ?? []), ...(accepted ?? [])]) {
    const mint = issuerUrl(raw);
    if (
      mint &&
      !isHiddenTestMint(mint, allowTest) &&
      (trusted?.includes(mint) || !isMintDeleted(rows, mint))
    )
      mints.add(mint);
  }
  return [...mints];
});

const ruleSetting = Atom.keepAlive(liveSettingAtom("mintSwapRules"));

export const mintSwapRulesAtom = Atom.readable((get) => {
  const value = get(ruleSetting);
  if (!AsyncResult.isSuccess(value)) return undefined;
  const allowTest = get(allowTestMintsAtom);
  return (value.value ?? []).filter(
    ({ source }) =>
      issuerUrl(source) === source && !isHiddenTestMint(source, allowTest),
  );
});

const Waiting = Schema.Struct({
  text: Schema.String,
  contactId: Schema.optional(Schema.String),
  requestId: Schema.optional(Schema.String),
});
export type WaitingToken = typeof Waiting.Type;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Waiting));
export const tokenDetails = (raw: string) => {
  const text = extractTokenText(raw);
  const parsed = text && parseTokenText(text);
  if (!parsed || !parsed.mint || !text) return null;
  const mint = issuerUrl(parsed.mint);
  return mint
    ? { text, mint, amount: parsed.amount, unit: parsed.unit ?? "sat" }
    : null;
};

export interface ReviewToken {
  /** Older funds and change can have no matching payment record. */
  readonly id: OperationId | null;
  readonly mint: string;
  readonly amount: number;
  readonly unit: string;
  readonly proofIds: readonly ProofId[];
  readonly swapFailed?: boolean;
  readonly contactId: string | null;
}
/** Every payment waiting at one new mint, reviewed as one decision. */
export interface MintReview {
  readonly mint: string;
  readonly payments: readonly ReviewToken[];
}
export const reviewTokenAtom = Atom.keepAlive(
  Atom.make<ReviewToken | MintReview | null>(null),
);

const inboxRevision = Atom.keepAlive(Atom.make(0));
const inboxKey = Atom.readable((get) =>
  Option.getOrNull(AsyncResult.value(get(ownerStorageAtom)))?.key(
    "linky.cashu.review.v1",
  ),
);

export const waitingTokensAtom = Atom.readable((get) => {
  get(inboxRevision);
  const key = get(inboxKey);
  if (!key) return [];
  return readClaimInbox(get(platformAtom).kv, key).flatMap((raw) => {
    const item = Option.getOrNull(decode(raw));
    return item ? [item] : [];
  });
});

export const removeReviewed = (
  registry: AtomRegistry.AtomRegistry,
  items: readonly WaitingToken[],
) => {
  const key = registry.get(inboxKey);
  if (!key || !items.length) return;
  for (const item of items)
    removeFromClaimInbox(
      registry.get(platformAtom).kv,
      key,
      JSON.stringify(item),
    );
  registry.update(inboxRevision, (n) => n + 1);
};

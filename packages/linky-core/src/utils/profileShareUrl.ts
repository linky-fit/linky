import { decodeNpub } from "@linky-fit/linkstr";
import { parseNip05IdentifierInput } from "./nostrNip05";
import { safeDecodeURIComponent } from "./url";

const PROFILE_SHARE_URL =
  /^https?:\/\/(?:www\.)?linky\.fit\/p\/([^/?#]+)\/?(?:[?#].*)?$/i;

export const buildProfileShareUrl = (npubOrName: string): string =>
  `https://linky.fit/p/${encodeURIComponent(npubOrName)}`;

/** A physical tag stays tied to the same identity even if its owner changes names. */
export const buildNfcProfileUrl = (npub: string): string =>
  `${buildProfileShareUrl(npub)}?nfc=1`;

export type ProfileShareUrlTarget =
  | { kind: "npub"; npub: string }
  | { kind: "name"; identifier: string };

export const parseProfileShareUrl = (
  value: string,
): ProfileShareUrlTarget | null => {
  const segment = PROFILE_SHARE_URL.exec(value.trim())?.[1];
  if (!segment) return null;
  const target = safeDecodeURIComponent(segment).trim();
  if (/^npub1/i.test(target)) {
    const npub = target.toLowerCase();
    return decodeNpub(npub) ? { kind: "npub", npub } : null;
  }
  const identifier = parseNip05IdentifierInput(target);
  return identifier
    ? { kind: "name", identifier: identifier.identifier }
    : null;
};

export const normalizeContactSearchQuery = (value: string): string => {
  const target = parseProfileShareUrl(value);
  return target
    ? target.kind === "npub"
      ? target.npub
      : target.identifier
    : value.trim();
};

export const buildOwnProfileShareUrl = (
  npub: string,
  lightningAddress: string | null,
  ownedLightningAddresses: readonly string[],
): string => {
  const [name, domain] = (lightningAddress ?? "").toLowerCase().split("@");
  const owns =
    domain === "linky.fit" &&
    name &&
    ownedLightningAddresses.some(
      (a) => a.toLowerCase() === `${name}@linky.fit`,
    );
  return buildProfileShareUrl(owns ? name : npub);
};

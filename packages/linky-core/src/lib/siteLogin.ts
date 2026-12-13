import type * as LA from "@linky-fit/linkauth/signer";
import * as LSTR from "@linky-fit/linkstr";
import { safeDecodeURIComponent } from "../utils/url";
export type SiteLoginRequest =
  | { channel: "relay"; request: LSTR.NostrConnectRequest }
  | { channel: "linkauth"; login: LA.LinkauthLogin };
export type SiteLoginRefusal =
  | Exclude<
      Extract<LA.ResolveLinkauthResult, { ok: false }>["reason"],
      "not-a-linkauth-link"
    >
  | "linkauth-available";
export type PendingSiteLogin =
  | SiteLoginRequest
  | { channel: "checking"; origin: string }
  | { channel: "refused"; origin: string | null; reason: SiteLoginRefusal };
export const describeSiteLogin = (l: SiteLoginRequest) =>
  l.channel === "linkauth"
    ? {
        audience: l.login.audience,
        name: l.login.domain.name,
        image: l.login.domain.icon,
        verified: true,
        linksDevice: false,
        fromOtherScreen: l.login.delivery.kind === "nostr",
      }
    : {
        audience: LSTR.linkauthAudience(l.request),
        name: l.request.name?.trim() || null,
        image: l.request.image,
        verified: false,
        linksDevice: LSTR.requestsDeviceAuthorization(l.request),
        fromOtherScreen: true,
      };
export const readNostrConnectUriFromHash = (hash: string): string | null => {
  const v = hash.replace(/^#/, "").trim();
  if (/^nostrconnect:/i.test(v)) return v;
  if (!/^nostrconnect%3a/i.test(v)) return null;
  const dec = safeDecodeURIComponent(v);
  return /^nostrconnect:/i.test(dec) ? dec : null;
};

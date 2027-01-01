import { LINKAUTH_PERMISSION } from "@linky-fit/linkauth/signer";
import {
  requestsDeviceAuthorization,
  type NostrConnectRequest,
} from "@linky-fit/linkstr";

export type { ConnectedApp } from "@linky-fit/linksync";

/**
 * Whether a `nostrconnect://` link asks for the one-shot site login instead of
 * a connection: only Linkauth clients name these permissions.
 */
export const asksForSiteLogin = (request: NostrConnectRequest): boolean =>
  request.perms.includes(LINKAUTH_PERMISSION) ||
  requestsDeviceAuthorization(request);

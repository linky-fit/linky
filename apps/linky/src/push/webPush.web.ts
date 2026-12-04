import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { identityFromNsec } from "@linky-fit/linkstr";
import { pushServerUrl } from "../platform/config";
import * as webPush from "../platform/webPush.web";

webPush.configurePushServer(pushServerUrl);

const pubkeyLinkOf = (currentNsec: string) => {
  const pubkey = identityFromNsec(currentNsec)?.pubkey;
  return pubkey === undefined ? {} : { pubkey };
};

/** Web Push on the service the build names, with the inspector told of each registration and its removal. */
export const webPushOps = {
  ...webPush,
  registerPushNotifications: async (currentNsec: string) => {
    const result = await webPush.registerPushNotifications(currentNsec);
    if (getInspectorEmissionEnabled())
      reportAppLog({
        tag: "push.webRegistered",
        summary: result.success
          ? "web push registered"
          : "web push registration failed",
        links: pubkeyLinkOf(currentNsec),
        payload: result.success ? {} : { error: result.error ?? "unknown" },
      });
    return result;
  },
  unregisterPushNotifications: async (currentNsec: string) => {
    const disabled = await webPush.unregisterPushNotifications(currentNsec);
    if (getInspectorEmissionEnabled())
      reportAppLog({
        tag: "push.webUnregistered",
        summary: disabled
          ? "web push unregistered"
          : "web push unregistration failed",
        links: pubkeyLinkOf(currentNsec),
        payload: { disabled },
      });
    return disabled;
  },
};

export const loadWebPush = () => Promise.resolve(webPushOps);

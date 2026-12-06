import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";
import { requireNativeModule, type NativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { inboundLinks } from "./pendingLinks";

declare class ExpoLinkingModule extends NativeModule<{
  onURLReceived: (event: { readonly url: string }) => void;
}> {
  getLinkingURL(): string | null;
  clearInitialURL(): void;
}

/**
 * expo-linking's native side keeps the newest URL the system opened the app
 * with in process memory, across reloads of the JS runtime, as the Capacitor
 * shell kept its pending link. Its events fire for every URL, a repeated one
 * included.
 */
const linking = requireNativeModule<ExpoLinkingModule>("ExpoLinking");

const offer = (url: string | null): void => {
  const link = url === null ? null : readInboundUrl(url);
  if (link === null) return;
  inboundLinks.offer({
    link,
    source: "url",
    release: () => linking.clearInitialURL(),
  });
};

let offeredTap: string | null = null;

/**
 * expo-notifications keeps the newest tap in native memory too, so a reload
 * of the JS finds it again until cleared; at a cold start its listener may
 * deliver that same tap once more.
 */
const offerTap = (response: Notifications.NotificationResponse | null) => {
  if (response === null) return;
  const { date, request } = response.notification;
  // A local notification's identifier is its tag, which a later one reuses.
  const id = `${request.identifier}@${date}`;
  if (id === offeredTap) return;
  offeredTap = id;
  inboundLinks.offer({
    link: {
      _tag: "NotificationOpen",
      detail: response.notification.request.content.data,
    },
    source: "notification",
    release: () => Notifications.clearLastNotificationResponse(),
  });
};

/** Offers the link or tapped notification the app was opened with, and each one the system delivers while it runs. */
export const listenForSystemLinks = (): (() => void) => {
  offer(linking.getLinkingURL());
  offerTap(Notifications.getLastNotificationResponse());
  const urls = linking.addListener("onURLReceived", ({ url }) => offer(url));
  const taps = Notifications.addNotificationResponseReceivedListener(offerTap);
  return () => {
    urls.remove();
    taps.remove();
  };
};

/** Drops the link and the tap the system still holds, so a sign-out leaves none for the next account. */
export const forgetSystemLinks = (): void => {
  linking.clearInitialURL();
  Notifications.clearLastNotificationResponse();
};

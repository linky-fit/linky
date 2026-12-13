import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";
import { requireNativeModule, type NativeModule } from "expo";
import * as Notifications from "expo-notifications";
import {
  clearPendingNfcLink,
  onNfcLink,
  pendingNfcLink,
} from "../nfc/nfc.native";
import { isSelfRead } from "../nfc/selfRead";
import { inboundLinks } from "./pendingLinks";

declare class ExpoLinkingModule extends NativeModule<{
  onURLReceived: (event: { readonly url: string }) => void;
}> {
  getLinkingURL(): string | null;
  clearInitialURL(): void;
}

const linking = requireNativeModule<ExpoLinkingModule>("ExpoLinking");
const clearLinkingUrl = () => linking.clearInitialURL();

const offer = (url: string | null, release: () => void): void => {
  if (url === null) return;
  if (isSelfRead(url)) return release();
  const link = readInboundUrl(url);
  if (link !== null) inboundLinks.offer({ link, source: "url", release });
};

let offeredTap: string | null = null;
const offerTap = (response: Notifications.NotificationResponse | null) => {
  if (response === null) return;
  const { date, request } = response.notification;
  const id = `${request.identifier}@${date}`;
  if (id === offeredTap) return;
  offeredTap = id;
  inboundLinks.offer({
    link: { _tag: "NotificationOpen", detail: request.content.data },
    source: "notification",
    release: () => Notifications.clearLastNotificationResponse(),
  });
};

export const listenForSystemLinks = (): (() => void) => {
  offer(linking.getLinkingURL(), clearLinkingUrl);
  offer(pendingNfcLink(), clearPendingNfcLink);
  offerTap(Notifications.getLastNotificationResponse());
  const urls = linking.addListener("onURLReceived", ({ url }) =>
    offer(url, clearLinkingUrl),
  );
  const tags = onNfcLink((url) => offer(url, clearPendingNfcLink));
  const taps = Notifications.addNotificationResponseReceivedListener(offerTap);
  return () => {
    urls.remove();
    tags();
    taps.remove();
  };
};

export const forgetSystemLinks = (): void => {
  linking.clearInitialURL();
  clearPendingNfcLink();
  Notifications.clearLastNotificationResponse();
};

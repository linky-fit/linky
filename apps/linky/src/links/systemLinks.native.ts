import { readInboundUrl } from "@linky-fit/linky-core/lib/misc";
import { requireNativeModule, type NativeModule } from "expo";
import * as Notif from "expo-notifications";
import * as Nfc from "../nfc/nfc.native";
import { isSelfRead } from "../nfc/selfRead";
import { inboundLinks } from "./pendingLinks";
declare class ExpoLinkingModule extends NativeModule<{
  onURLReceived: (event: { readonly url: string }) => void;
}> {
  getLinkingURL(): string | null;
  clearInitialURL(): void;
}
const linking = requireNativeModule<ExpoLinkingModule>("ExpoLinking");
const clearUrl = () => linking.clearInitialURL();
const offer = (url: string | null, release: () => void): void => {
  if (url === null) return;
  if (isSelfRead(url)) return release();
  const link = readInboundUrl(url);
  if (link) inboundLinks.offer({ link, source: "url", release });
};
let offeredTap: string | null = null;
const offerTap = (res: Notif.NotificationResponse | null) => {
  if (!res) return;
  const { date, request } = res.notification;
  const id = `${request.identifier}@${date}`;
  if (id === offeredTap) return;
  offeredTap = id;
  inboundLinks.offer({
    link: { _tag: "NotificationOpen", detail: request.content.data },
    source: "notification",
    release: () => Notif.clearLastNotificationResponse(),
  });
};
export const listenForSystemLinks = (): (() => void) => {
  offer(linking.getLinkingURL(), clearUrl);
  offer(Nfc.pendingNfcLink(), Nfc.clearPendingNfcLink);
  offerTap(Notif.getLastNotificationResponse());
  const urls = linking.addListener("onURLReceived", ({ url }) =>
    offer(url, clearUrl),
  );
  const tags = Nfc.onNfcLink((url) => offer(url, Nfc.clearPendingNfcLink));
  const taps = Notif.addNotificationResponseReceivedListener(offerTap);
  return () => (urls.remove(), tags(), taps.remove());
};
export const forgetSystemLinks = (): void => {
  clearUrl();
  Nfc.clearPendingNfcLink();
  Notif.clearLastNotificationResponse();
};

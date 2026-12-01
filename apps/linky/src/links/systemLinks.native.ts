import { readInboundUrl } from "@linky-fit/linky-core/lib/inboundLink";
import { requireNativeModule, type NativeModule } from "expo";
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

/** Offers the link the app was opened with, and each one the system delivers while it runs. */
export const listenForSystemLinks = (): (() => void) => {
  offer(linking.getLinkingURL());
  const subscription = linking.addListener("onURLReceived", ({ url }) =>
    offer(url),
  );
  return () => subscription.remove();
};

/** Drops the link the system still holds, so a sign-out leaves none for the next account. */
export const forgetSystemLinks = (): void => linking.clearInitialURL();

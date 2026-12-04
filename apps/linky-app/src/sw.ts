import { configureServiceWorker } from "@linky-fit/linky/platform/sw.web";

declare const self: ServiceWorkerGlobalScope;
import { onchainOperator } from "./app/lib/configuredOnchainOperator";
import {
  ALLOW_INSECURE_LOCALHOST_RELAYS,
  recommendedNostrRelays,
} from "./utils/nostrRelays";

configureServiceWorker({
  precacheManifest: self.__WB_MANIFEST || [],
  readRelays: () => recommendedNostrRelays(),
  allowInsecureLocalhostRelays: ALLOW_INSECURE_LOCALHOST_RELAYS,
  onchainOperator,
});

import { configureServiceWorker } from "@linky-fit/linky/platform/sw.web";
import { onchainOperator } from "./app/lib/configuredOnchainOperator";
import {
  ALLOW_INSECURE_LOCALHOST_RELAYS,
  recommendedNostrRelays,
} from "./utils/nostrRelays";

configureServiceWorker({
  readRelays: () => recommendedNostrRelays(),
  allowInsecureLocalhostRelays: ALLOW_INSECURE_LOCALHOST_RELAYS,
  onchainOperator,
});

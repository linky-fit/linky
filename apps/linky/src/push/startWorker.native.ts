import { installSchnorrBackend, type SchnorrBackend } from "@linky-fit/linkstr";
import { requireOptionalNativeModule } from "expo";
import { distributionReady } from "../platform/distribution";
import { listenToCalls } from "../calls/system.native";
import { startPushedNotificationTask } from "./pushedNotificationTask.native";

const schnorr = requireOptionalNativeModule<SchnorrBackend>("LinkySchnorr");
if (schnorr) installSchnorrBackend(schnorr);

// Phones run no service worker; on Android a background task shows the pushes instead.
startPushedNotificationTask();

void distributionReady.then(listenToCalls);

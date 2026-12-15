import { installSchnorrBackend, type SchnorrBackend } from "@linky-fit/linkstr";
import { requireOptionalNativeModule } from "expo";
import { listenToCalls } from "../calls/system.native";
import { startPushedNotificationTask } from "./pushedNotificationTask.native";

const schnorr = requireOptionalNativeModule<SchnorrBackend>("LinkySchnorr");
if (schnorr) installSchnorrBackend(schnorr);

// Phones run no service worker; on Android a background task shows the pushes instead.
startPushedNotificationTask();

listenToCalls();

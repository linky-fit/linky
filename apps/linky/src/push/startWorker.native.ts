import { listenToCalls } from "../calls/system.native";
import { startPushedNotificationTask } from "./pushedNotificationTask.native";

// Phones run no service worker; on Android a background task shows the pushes instead.
startPushedNotificationTask();

listenToCalls();

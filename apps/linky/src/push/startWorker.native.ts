import { startPushedNotificationTask } from "./pushPlatform.native";
// Phones run no service worker; on Android a background task shows the pushes instead.
startPushedNotificationTask();

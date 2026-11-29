import { legacyHashRedirect } from "./legacyHash";

// Runs before expo-router reads the URL, so the router starts on the path.
const path = legacyHashRedirect(window.location.href);
if (path !== null) window.history.replaceState(null, "", path);

import { localStorageKv } from "../platform/browserStorage.web";
import { legacyHashRedirect } from "./legacyHash";
import { readServiceUrlSalt } from "./serviceUrlSalt";

// Runs before expo-router reads the URL, so the router starts on the path.
const path = legacyHashRedirect(
  window.location.href,
  readServiceUrlSalt(localStorageKv),
);
if (path !== null) window.history.replaceState(null, "", path);

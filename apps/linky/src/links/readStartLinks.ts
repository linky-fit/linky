import { localStorageKv } from "../platform/browserStorage.web";
import { readDeviceSalt } from "../navigation/deviceSalt";
import {
  acceptStartFragment,
  listenForFragmentLinks,
} from "./fragmentLinks.web";

// Runs before expo-router reads the URL, so the router starts on the path and no payload reaches it.
acceptStartFragment(readDeviceSalt(localStorageKv));
listenForFragmentLinks();

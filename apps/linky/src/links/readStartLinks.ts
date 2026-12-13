import { localStorageKv } from "../platform/browserStorage.web";
import { readDeviceSalt } from "../navigation/routes";
import * as FL from "./fragmentLinks.web";
// Runs before expo-router reads the URL, so the router starts on the path and no payload reaches it.
FL.acceptStartFragment(readDeviceSalt(localStorageKv));
FL.listenForFragmentLinks();

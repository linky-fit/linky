import { installPolyfills } from "@evolu/react-native/polyfills";
import { install } from "react-native-quick-crypto";

// Hermes has no Web Crypto; identity's PBKDF2 and slip39-ts (through uncrypto, at load) need crypto.subtle.
install();
installPolyfills();

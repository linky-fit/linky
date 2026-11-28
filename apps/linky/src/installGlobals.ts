import { installInspectorSink } from "@linky-fit/linky-core/inspector/inspector";
import { installFallbackLanguage } from "@linky-fit/linky-core/utils/formatting";
import { deviceLanguage } from "./platform/deviceLanguage";

// Rows hold decrypted plaintext; until a dev collector exists they are dropped on every platform.
installInspectorSink({ enabled: () => false, report: () => {} });
installFallbackLanguage(deviceLanguage);

import { installInspectorSink } from "@linky-fit/linky-core/inspector";
import { installFallbackLanguage } from "@linky-fit/linky-core/utils";
import { appInspector } from "./inspector/inspector";
import { formattingLanguage } from "./platform/device";
// Records nothing until boot reads the user's inspector choices.
installInspectorSink(appInspector.sink);
installFallbackLanguage(formattingLanguage);

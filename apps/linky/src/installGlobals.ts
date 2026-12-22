import "./platform/distribution";
import { installInspectorSink } from "@linky-fit/linky-core/inspector/inspector";
import { installFallbackLanguage } from "@linky-fit/linky-core/utils/formatting";
import { appInspector } from "./inspector/appInspector";
import { formattingLanguage } from "./platform/appLanguage";

// Records nothing until boot reads the user's inspector choices.
installInspectorSink(appInspector.sink);
installFallbackLanguage(formattingLanguage);

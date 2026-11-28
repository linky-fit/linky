import { installInspectorSink } from "@linky-fit/linky-core/inspector/inspector";
import { browserInspectorSink } from "./reportInspectorRows";

installInspectorSink(browserInspectorSink);

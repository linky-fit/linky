import { inspectorLogStorage } from "../platform/inspectorLogStorage";
import { makeAppInspector } from "./inspector";

/** The one inspector of this JS context, installed as the inspector sink before anything reports. */
export const appInspector = makeAppInspector(inspectorLogStorage);

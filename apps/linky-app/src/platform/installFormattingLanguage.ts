import { installFallbackLanguage } from "@linky-fit/linky-core/utils/formatting";
import { getPageOrBrowserLanguage } from "./browserLanguage";

installFallbackLanguage(getPageOrBrowserLanguage);

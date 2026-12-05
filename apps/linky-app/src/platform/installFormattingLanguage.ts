import { installFallbackLanguage } from "@linky-fit/linky-core/utils/formatting";
import { getPageOrBrowserLanguage } from "@linky-fit/linky/platform/browserLanguage.web";

installFallbackLanguage(getPageOrBrowserLanguage);

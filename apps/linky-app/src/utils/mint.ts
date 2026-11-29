import {
  mainMintUrlFromEnv,
  presetMintsFromEnv,
} from "@linky-fit/linky-core/platform/appConfig";
import { envMainMintUrl } from "../platform/buildEnv";

export const MAIN_MINT_URL = mainMintUrlFromEnv(envMainMintUrl);

export const PRESET_MINTS = presetMintsFromEnv(envMainMintUrl);

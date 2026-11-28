import { mainMintUrlFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { PRODUCTION_MINTS } from "@linky-fit/linky-core/utils/mint";
import { envMainMintUrl } from "../platform/buildEnv";

const configuredMainMintUrl = (envMainMintUrl ?? "").trim();

export const MAIN_MINT_URL = mainMintUrlFromEnv(envMainMintUrl);

export const PRESET_MINTS = configuredMainMintUrl
  ? [configuredMainMintUrl]
  : [
      PRODUCTION_MINTS[0],
      "https://testnut.cashu.space",
      ...PRODUCTION_MINTS.slice(1),
    ];

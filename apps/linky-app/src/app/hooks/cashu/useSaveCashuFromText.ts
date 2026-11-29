import {
  useSaveCashuFromText as useCoreSaveCashuFromText,
  type SaveCashuDestination,
  type UseSaveCashuFromTextParams,
} from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";
import { navigateTo } from "../../../hooks/useRouting";

export type { SaveCashuFromTextOptions } from "@linky-fit/linky-core/react/wallet/useSaveCashuFromText";

const navigate = (route: SaveCashuDestination) => navigateTo({ route });

/** `useSaveCashuFromText` opening the wallet or the tokens over the hash routes. */
export const useSaveCashuFromText = (
  params: Omit<UseSaveCashuFromTextParams, "navigate">,
) => useCoreSaveCashuFromText({ ...params, navigate });

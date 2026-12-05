import React from "react";
import { requestPersistentStorage } from "@linky-fit/linky/platform/persistentStorage.web";

interface UseStoragePersistRequestEffectParams {
  refreshKey: unknown;
}

export const useStoragePersistRequestEffect = ({
  refreshKey,
}: UseStoragePersistRequestEffectParams): void => {
  React.useEffect(() => requestPersistentStorage(), [refreshKey]);
};

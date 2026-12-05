import { CashuOperationId } from "@linky-fit/linksync";
import type { TokenTransfer } from "@linky-fit/linkshu";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useMemo } from "react";
import { useRouteItem } from "../../navigation/navigate";

export interface RouteTransfer {
  readonly id: CashuOperationId;
  readonly transfer: TokenTransfer;
}

const idOf = (item: RouteTransfer) => item.id;

/** The transfer the token screen's path names, once the inventory was read. */
export const useRouteTransfer = () => {
  const { loaded, transfers } = useWalletInventory();
  const items = useMemo(
    () =>
      transfers.flatMap((transfer): RouteTransfer[] => {
        const id = CashuOperationId.fromUnknown(transfer.id);
        return id.ok ? [{ id: id.value, transfer }] : [];
      }),
    [transfers],
  );
  return useRouteItem("cashuToken", "id", loaded ? items : null, idOf);
};

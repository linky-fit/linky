import {
  useOnchainConfig as useCoreOnchainConfig,
  useOnchainTransferCommands as useCoreOnchainTransferCommands,
  useOnchainTransfersSync as useCoreOnchainTransfersSync,
  type OnchainTransferCommandsOptions,
} from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import type { OnchainConfigState } from "@linky-fit/linky-core/state/wallet/onchainConfig";
import { navigateTo } from "../../hooks/useRouting";
import { onchainOperator } from "../lib/configuredOnchainOperator";

export {
  useOnchainTransfers,
  useOnchainTransfersShown,
} from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";

const navigation: OnchainTransferCommandsOptions = {
  openChat: (id) => navigateTo({ route: "chat", id }),
  openTransfer: (id) => navigateTo({ route: "onchainTransfer", id }),
};

/** Derives the transfers' phases into `onchainTransfersAtom`; `OnchainTransfersSync` runs it while the feature shows. */
export const useOnchainTransfersSync = (): void =>
  useCoreOnchainTransfersSync(onchainOperator);

/** Follows the on-chain config while a transfer screen is open. */
export const useOnchainConfig = (): OnchainConfigState =>
  useCoreOnchainConfig(onchainOperator);

/** Requesting, cancelling and paying transfers, and opening the support chat. */
export const useOnchainTransferCommands = () =>
  useCoreOnchainTransferCommands(onchainOperator, navigation);

import { applyOnchainTransferAppMessage } from "@linky-fit/linky-core/lib/onchainTransferInbox";

const settled = () => {};
let previous: Promise<void> = Promise.resolve();

/**
 * Applies the on-chain operator's updates one after another: the inbox hands
 * the next one over before the last one is stored, and two that both read the
 * old revision could otherwise store the older one last.
 */
export const applyOnchainOperatorUpdate: typeof applyOnchainTransferAppMessage =
  (event, context) => {
    const applied = previous.then(() =>
      applyOnchainTransferAppMessage(event, context),
    );
    previous = applied.then(settled, settled);
    return applied;
  };

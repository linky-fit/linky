import { applyOnchainTransferAppMessage } from "@linky-fit/linky-core/lib/onchainTransferInbox";

const settled = () => {};
let previous: Promise<void> = Promise.resolve();

// Serialize operator deliveries so a slower read cannot overwrite a newer revision.
export const applyOnchainOperatorUpdate: typeof applyOnchainTransferAppMessage =
  (event, context) => {
    const applied = previous.then(() =>
      applyOnchainTransferAppMessage(event, context),
    );
    previous = applied.then(settled, settled);
    return applied;
  };

import type { MintUrl } from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import {
  createId,
  type ContactId,
  type OnchainTransferId,
} from "@linky-fit/linksync";
import { OutboxRef, type Pubkey } from "@linky-fit/linkstr";
import {
  AsyncResult,
  linkstrConfigAtom,
  RegistryContext,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import {
  amountWithServiceFee,
  canUserCancel,
  onchainTransferChannel,
  type OnchainConfig,
  type OnchainTransferMessage,
} from "@linky-fit/onchain-transfer";
import { Cause, Exit } from "effect";
import React from "react";
import type { I18nKey } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { formatMiddleDots } from "../../utils/formatting";
import { nowSeconds } from "../../utils/time";
import type { OnchainOperator } from "../../lib/onchainOperator";
import {
  isOnchainSendUnpaid,
  newOnchainTransferProblem,
  onchainSendPaymentRequest,
  onchainTransferView,
  planOnchainTransfer,
  type NewOnchainTransferDraft,
  type OnchainTransferView,
} from "../../lib/onchainTransfers";
import {
  buildCashuPaymentRequestMessage,
  parseCashuPaymentRequestMessage,
} from "../../lib/paymentRequestMessage";
import {
  paidAtSecByRequestId,
  receivedSatByRequestId,
} from "../../lib/paymentRequestStatus";
import { runWrite } from "../../lib/storeWrite";
import { isFeatureEnabled } from "../../platform/features";
import { currentNpubAtom } from "../../state/session/session";
import {
  onchainConfigAtom,
  type OnchainConfigState,
} from "../../state/wallet/onchainConfig";
import {
  onchainTransfersAtom,
  paidOnchainSendIdsAtom,
} from "../../state/wallet/onchainTransfers";
import { walletCommandsAtom } from "../../state/wallet/walletCommands";
import { useSaveNpubContact } from "../contacts/useSaveNpubContact";
import { useDisplayAmounts } from "../displayAmounts";
import { useSetStatus } from "../shell";
import { useTranslation } from "../useTranslation";
import {
  useOnchainTransferRecords,
  useOnchainTransfersRepository,
  useTransactionRecords,
} from "../useLinksync";
import { useOwnNprofile } from "./useOwnNprofile";

/** Derives the transfers' phases from their rows and the payment history into `onchainTransfersAtom`. */
export const useOnchainTransfersSync = (
  onchainOperator: OnchainOperator | null,
): void => {
  const records = useOnchainTransferRecords();
  const transactions = useTransactionRecords();
  const setTransfers = useAtomSet(onchainTransfersAtom);
  const transfers = useOnchainTransfersRepository();
  const registry = React.useContext(RegistryContext);
  React.useEffect(() => {
    if (onchainOperator === null) return;
    if (!records.length) {
      setTransfers([]);
      return;
    }
    const operator = onchainOperator.pubkey;
    const history = {
      paidAtSec: paidAtSecByRequestId(transactions),
      received: receivedSatByRequestId(transactions),
    };
    const pending = paidAtSecByRequestId(transactions, "pending");
    const declined = paidAtSecByRequestId(transactions, "declined");
    const remembered = new Set(registry.get(paidOnchainSendIdsAtom));
    const views = records.flatMap((record) => {
      const view = onchainTransferView(record, operator, history);
      if (!view) return [];
      if (view.direction === "send" && record.sentAtSec === null) {
        const id = PaymentRequestId.make(view.id);
        const paid = history.paidAtSec.get(id);
        if (paid !== undefined) {
          void runWrite(transfers.update(view.id, { sentAtSec: paid })).then(
            (result) => {
              if (!result.ok)
                reportAppLog({
                  tag: "pay.step",
                  summary: "Failed to record on-chain payment",
                  links: { onchainTransfer: view.id },
                  payload: { error: result.error },
                });
            },
          );
        } else if (pending.has(id)) remembered.add(view.id);
        else if (declined.has(id)) remembered.delete(view.id);
      }
      return [view];
    });
    if (
      remembered.size !== registry.get(paidOnchainSendIdsAtom).length ||
      registry.get(paidOnchainSendIdsAtom).some((id) => !remembered.has(id))
    )
      registry.set(paidOnchainSendIdsAtom, [...remembered]);
    setTransfers(views);
  }, [
    onchainOperator,
    records,
    setTransfers,
    transactions,
    transfers,
    registry,
  ]);
  React.useEffect(() => () => setTransfers(null), [setTransfers]);
};

const UNAVAILABLE: OnchainConfigState = { status: "unavailable" };

/** Follows the on-chain config while a transfer screen is open. */
export const useOnchainConfig = (
  onchainOperator: OnchainOperator | null,
): OnchainConfigState => {
  const state = useAtomValue(onchainConfigAtom);
  if (onchainOperator === null) return UNAVAILABLE;
  return AsyncResult.isSuccess(state)
    ? state.value
    : AsyncResult.isFailure(state)
      ? UNAVAILABLE
      : { status: "loading" };
};

const outboxRef = (message: OnchainTransferMessage) =>
  OutboxRef.make(`onchainTransfer:${message.type}:${message.transferId}`);

export interface OnchainTransferCommandsOptions {
  /** Where the commands lead: the support chat and a requested transfer. */
  readonly openChat: (id: ContactId) => void;
  readonly openTransfer: (id: OnchainTransferId) => void;
  /** Refuses a second payment of a send paid in this run before the payment history shows it paid, in `paidOnchainSendIdsAtom`. */
  readonly rememberPaidSends?: boolean;
}

/** Requesting, cancelling and paying transfers, and opening the support chat. */
export const useOnchainTransferCommands = (
  onchainOperator: OnchainOperator | null,
  {
    openChat,
    openTransfer,
    rememberPaidSends = false,
  }: OnchainTransferCommandsOptions,
) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const registry = React.useContext(RegistryContext);
  const transfers = useOnchainTransfersRepository();
  const { enqueueOutbox } = useLinkstrCommands();
  const saveNpubContact = useSaveNpubContact();
  const ownNprofile = useOwnNprofile(useAtomValue(currentNpubAtom));
  const walletCommands = useAtomValue(walletCommandsAtom);
  const { formatDisplayedAmountText } = useDisplayAmounts();

  const fail = React.useCallback(
    (key: I18nKey, id: string, detail: string) => {
      setStatus(t(key));
      reportAppLog({
        tag: "onchainTransfer.failed",
        summary: "A step of an on-chain transfer failed on this device",
        links: { onchainTransfer: id },
        payload: { error: detail, shown: key },
      });
    },
    [setStatus, t],
  );

  const send = React.useCallback(
    async (operator: Pubkey, message: OnchainTransferMessage) => {
      const exit = await enqueueOutbox({
        op: {
          _tag: "appMessage",
          draft: onchainTransferChannel.draft(operator, message),
        },
        ref: outboxRef(message),
      });
      if (Exit.isSuccess(exit)) return exit.value.rumorId;
      fail(
        message.type === "cancel"
          ? "onchainTransferCancelUnconfirmed"
          : "onchainTransferRequestFailed",
        message.transferId,
        Cause.pretty(exit.cause),
      );
      return null;
    },
    [enqueueOutbox, fail],
  );

  /** Opens the support chat, saving the operator as a contact unless it is one. */
  const contactSupport = React.useCallback(
    (transferId: OnchainTransferId | null) => {
      if (onchainOperator === null) return;
      const contactId =
        saveNpubContact(onchainOperator.npub)?.contact.id ?? null;
      reportAppLog({
        tag: "onchainTransfer.supportOpened",
        summary: "The user opened the support chat from an on-chain transfer",
        links: transferId === null ? {} : { onchainTransfer: transferId },
        payload: { opened: contactId !== null },
      });
      if (contactId !== null) openChat(contactId);
    },
    [onchainOperator, openChat, saveNpubContact],
  );

  /**
   * Pays the operator for an on-chain send: the amount plus the fee as a
   * NUT-18 payment naming the transfer, from the usual payment flow, which
   * reviews it only when a mint has to be added. `onPaid` records the time.
   */
  const payOnchainSend = React.useCallback(
    (
      transfer: Pick<
        OnchainTransferView,
        "id" | "amount" | "sendAmount" | "payoutAddress"
      >,
      config: OnchainConfig,
      sourceMint?: MintUrl,
    ): void => {
      if (onchainOperator === null || transfer.payoutAddress === null) return;
      const request = parseCashuPaymentRequestMessage(
        onchainSendPaymentRequest(
          transfer,
          config.mintUrl,
          onchainOperator.pubkey,
          registry.get(linkstrConfigAtom)?.writeRelays ?? [],
        ),
      );
      if (request === null) {
        setStatus(t("onchainTransferRequestFailed"));
        return;
      }
      reportAppLog({
        tag: "onchainTransfer.sendTapped",
        summary: `Paying the on-chain operator ${transfer.sendAmount} sat for the transfer`,
        links: { onchainTransfer: transfer.id, paymentRequest: transfer.id },
        payload: { amount: transfer.sendAmount },
      });
      void walletCommands?.read().payOnchainTransferPaymentRequest(request, {
        sourceMint,
        // The operator may deny or the user cancel while the payment is reviewed or in flight; a transfer the atom does not hold yet was just stored.
        isPaymentAuthorized: () => {
          if (
            rememberPaidSends &&
            registry.get(paidOnchainSendIdsAtom).includes(transfer.id)
          )
            return false;
          const current = (registry.get(onchainTransfersAtom) ?? []).find(
            (candidate) => candidate.id === transfer.id,
          );
          return current === undefined || isOnchainSendUnpaid(current);
        },
        recipientName: formatMiddleDots(transfer.payoutAddress, 20),
        summary: t("onchainSendConfirmSummary").replace(
          "{amount}",
          formatDisplayedAmountText(transfer.amount),
        ),
        onPaid: (queued = false) => {
          if (rememberPaidSends)
            registry.set(paidOnchainSendIdsAtom, [
              ...registry.get(paidOnchainSendIdsAtom),
              transfer.id,
            ]);
          if (queued) return;
          void runWrite(
            transfers.update(transfer.id, {
              sentAtSec: nowSeconds(),
            }),
          ).then((outcome) => {
            if (!outcome.ok)
              fail("onchainSendPaidNotSaved", transfer.id, outcome.error);
          });
        },
      });
    },
    [
      fail,
      formatDisplayedAmountText,
      onchainOperator,
      registry,
      rememberPaidSends,
      setStatus,
      transfers,
      t,
      walletCommands,
    ],
  );

  /** Stores the transfer, sends the request, pays a send right away and opens the transfer; false when nothing was requested. */
  const requestOnchainTransfer = React.useCallback(
    async (
      draft: NewOnchainTransferDraft,
      config: OnchainConfig,
      sourceMint?: MintUrl,
    ): Promise<boolean> => {
      if (onchainOperator === null || !isFeatureEnabled("onchainTransfers"))
        return false;
      if (newOnchainTransferProblem(draft, config) !== null) return false;
      const operator = onchainOperator.pubkey;
      const id = createId<"OnchainTransfer">();
      let userPaymentRequest: string | null = null;
      if (draft.direction === "receive") {
        if (ownNprofile === null) {
          setStatus(t("profileMissingNpub"));
          return false;
        }
        // No amount: the deposit sets it.
        userPaymentRequest = buildCashuPaymentRequestMessage({
          amount: null,
          mintUrls: [config.mintUrl],
          recipientNprofile: ownNprofile,
          requestId: PaymentRequestId.make(id),
        });
      }
      const planned = planOnchainTransfer({
        draft,
        config,
        id,
        nowSec: nowSeconds(),
        operator,
        userPaymentRequest,
      });
      if (planned === null) {
        setStatus(t("onchainTransferRequestFailed"));
        return false;
      }
      const stored = await runWrite(transfers.insert(planned.row));
      if (!stored.ok) {
        fail("onchainTransferRequestFailed", id, stored.error);
        return false;
      }
      const rumorId = await send(operator, planned.request);
      if (rumorId === null) {
        // Never sent, so the transfer must not wait for an answer.
        void runWrite(
          transfers.update(id, { cancelledAtSec: planned.row.createdAtSec }),
        );
        return false;
      }
      reportAppLog({
        tag: "onchainTransfer.requested",
        summary:
          draft.amount === null
            ? "Requested an on-chain receive of any amount"
            : `Requested an on-chain ${draft.direction} of ${draft.amount} sat`,
        links: { onchainTransfer: id, paymentRequest: id, rumor: rumorId },
        payload: {
          direction: draft.direction,
          amount: draft.amount,
          feeBasisPoints: planned.request.feeBasisPoints,
          network: config.network,
        },
      });
      if (draft.direction === "send" && draft.amount !== null) {
        payOnchainSend(
          {
            id,
            amount: draft.amount,
            sendAmount: amountWithServiceFee(
              draft.amount,
              planned.request.feeBasisPoints,
            ),
            payoutAddress: planned.request.payoutAddress ?? null,
          },
          config,
          sourceMint,
        );
      }
      openTransfer(id);
      return true;
    },
    [
      fail,
      onchainOperator,
      openTransfer,
      ownNprofile,
      payOnchainSend,
      send,
      setStatus,
      transfers,
      t,
    ],
  );

  const cancelOnchainTransfer = React.useCallback(
    async (transfer: OnchainTransferView): Promise<void> => {
      if (onchainOperator === null || !canUserCancel(transfer.phase)) return;
      if (registry.get(paidOnchainSendIdsAtom).includes(transfer.id)) return;
      const rumorId = await send(onchainOperator.pubkey, {
        v: 1,
        type: "cancel",
        transferId: transfer.id,
      });
      if (rumorId === null) return;
      const written = await runWrite(
        transfers.update(transfer.id, {
          cancelledAtSec: nowSeconds(),
        }),
      );
      if (!written.ok)
        fail("onchainTransferCancelUnconfirmed", transfer.id, written.error);
      reportAppLog({
        tag: "onchainTransfer.cancelSent",
        summary: `Asked the on-chain operator to cancel the transfer (${transfer.phase})`,
        links: {
          onchainTransfer: transfer.id,
          paymentRequest: transfer.id,
          rumor: rumorId,
        },
        payload: { phase: transfer.phase, direction: transfer.direction },
      });
    },
    [fail, onchainOperator, registry, send, transfers],
  );

  /** Pays an on-chain send the user still owes, e.g. one whose payment did not go through right after requesting. */
  const sendOnchainTransferPayment = React.useCallback(
    (
      transfer: OnchainTransferView,
      config: OnchainConfig,
      sourceMint?: MintUrl,
    ): void => {
      if (!isOnchainSendUnpaid(transfer)) return;
      payOnchainSend(transfer, config, sourceMint);
    },
    [payOnchainSend],
  );

  return {
    cancelOnchainTransfer,
    contactSupport,
    requestOnchainTransfer,
    sendOnchainTransferPayment,
  };
};

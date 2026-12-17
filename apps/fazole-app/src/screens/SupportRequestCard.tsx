import { Amount, Button, Notice, Pill, Row, Stack, Text } from "@linky-fit/ui";
import { Result } from "effect";
import { useState } from "react";
import { copy } from "../copy";
import {
  satsToCzk,
  supportRequestStatus,
  type SupportMessage,
  type SupportRequest,
} from "../domain";
import { formatCzkValue, formatWhole } from "../format";
import { useAppServices, useCzkRate, useWithdrawals } from "../services/react";
import type { WithdrawalQuote, WithdrawFailure } from "../services/withdrawals";
import { ConfirmDialog } from "./ConfirmDialog";

const statusTone = {
  requested: "info",
  pending: "info",
  paid: "accent",
} as const;

/**
 * A payment request support sent, shown like Linky shows one: the amount,
 * its note and where it stands; the merchant pays it after confirming the
 * amount and the most the fees take.
 */
export function SupportRequestCard({
  message,
  request,
  messages,
}: {
  readonly message: SupportMessage;
  readonly request: SupportRequest;
  readonly messages: readonly SupportMessage[];
}) {
  const { supportChat, withdrawals } = useAppServices();
  const rate = useCzkRate();
  const czkPerBtc = rate.status === "ready" ? rate.czkPerBtc : null;
  const withdrawalsMade = useWithdrawals();
  const status =
    request.requestId === null
      ? null
      : supportRequestStatus(request.requestId, messages, withdrawalsMade);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<WithdrawalQuote | null>(null);
  const [failure, setFailure] = useState<WithdrawFailure | null>(null);

  const sats = (value: number) => {
    const text = copy.satAmount(formatWhole(value));
    return czkPerBtc === null
      ? text
      : `${text} (${copy.approxCzk(formatCzkValue(satsToCzk(value, czkPerBtc)))})`;
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setFailure(null);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };
  const price = () =>
    run(async () => {
      const quoted = await supportChat.quoteRequest(message.text);
      if (Result.isFailure(quoted)) setFailure(quoted.failure);
      else setQuote(quoted.success);
    });
  const pay = (confirmed: WithdrawalQuote) => {
    setQuote(null);
    void run(async () => {
      const paid = await withdrawals.execute(confirmed);
      if (Result.isFailure(paid)) setFailure(paid.failure);
    });
  };

  return (
    <Stack testID="support-request" data-status={status ?? "unknown"} gap="$sm">
      <Row justifyContent="space-between" gap="$sm">
        <Text eyebrow>{copy.support.request}</Text>
        {status === null ? null : (
          <Pill
            size="sm"
            label={copy.support.requestStatuses[status]}
            tone={statusTone[status]}
          />
        )}
      </Row>
      {request.amountSats === null ? (
        <Text variant="caption" color="$colorMuted">
          {copy.support.anyAmount}
        </Text>
      ) : (
        <Amount
          size="md"
          value={formatWhole(request.amountSats)}
          unit={copy.sat}
          caption={
            czkPerBtc === null
              ? undefined
              : copy.approxCzk(
                  formatCzkValue(satsToCzk(request.amountSats, czkPerBtc)),
                )
          }
        />
      )}
      {request.description ? (
        <Text variant="caption" color="$colorMuted">
          {request.description}
        </Text>
      ) : null}
      {failure ? (
        <Notice
          tone="danger"
          title={copy.support.payFailed}
          description={copy.withdraw.failures[failure]}
        />
      ) : null}
      {request.payable && status === "requested" ? (
        <Button
          testID="support-request-pay"
          icon="Send"
          loading={busy}
          onPress={() => void price()}
        >
          {copy.support.pay}
        </Button>
      ) : null}
      <ConfirmDialog
        open={quote !== null}
        onClose={() => setQuote(null)}
        title={copy.support.payTitle}
        description={
          quote === null
            ? ""
            : copy.support.payDescription(
                sats(quote.amountSats),
                copy.satAmount(formatWhole(quote.feeSats)),
              )
        }
        confirm={copy.support.pay}
        onConfirm={() => {
          if (quote !== null) pay(quote);
        }}
      />
    </Stack>
  );
}

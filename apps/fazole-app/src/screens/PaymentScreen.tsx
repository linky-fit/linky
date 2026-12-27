import { useAnimatedQrFrame } from "@linky-fit/linky-core/react/useAnimatedQrFrame";
import {
  receiveQrModes,
  type ReceiveQrMode,
} from "@linky-fit/linky-core/utils/receiveMethod";
import {
  Amount,
  Button,
  Card,
  EmptyState,
  Icon,
  IconButton,
  Notice,
  Pill,
  QRCode,
  Row,
  SegmentedControl,
  Spinner,
  Stack,
  Text,
  TopBar,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { copy } from "../copy";
import {
  buildBitcoinPaymentUri,
  buildSpd,
  formatCzechIban,
  isMonetaIban,
  type CzechIban,
  type Payment,
  type ShopProfile,
} from "../domain";
import { formatCzkValue } from "../format";
import { copyText } from "../platform/clipboard";
import { navigateTo } from "../platform/hashRoute";
import type { BankWatchState } from "../services/bankPayments";
import type { BitcoinRequestFailure } from "../services/bitcoinPayments";
import {
  useAppServices,
  useBitcoinQrMode,
  useMonetaConnection,
  usePayment,
} from "../services/react";
import { showPaidBanner } from "../shell/paidBanner";
import { DetailRows } from "./DetailRows";
import { Page, WithTopBar } from "./Page";
import { statusTones } from "./paymentLabels";

const toTerminal = () => navigateTo("terminal");

const COPIED_MS = 2_000;

type Leg = "bank" | "bitcoin";

/** The customer-facing payment: an SPD QR for the bank, a BIP-321 QR for Lightning and Cashu. */
export function PaymentScreen({
  paymentId,
  shop,
}: {
  readonly paymentId: string;
  readonly shop: ShopProfile;
}) {
  const payment = usePayment(paymentId);
  return (
    <WithTopBar
      topBar={
        <TopBar
          title={copy.payment.title}
          leading={
            <IconButton
              testID="payment-close"
              icon="X"
              accessibilityLabel={copy.close}
              onPress={toTerminal}
            />
          }
        />
      }
    >
      {payment === undefined ? null : payment === null ? (
        <Page centered>
          <EmptyState
            icon="CircleAlert"
            title={copy.payment.notFound}
            description={copy.payment.notFoundDescription}
            action={
              <Button onPress={toTerminal}>
                {copy.payment.backToTerminal}
              </Button>
            }
          />
        </Page>
      ) : (
        <PaymentBody payment={payment} shop={shop} />
      )}
    </WithTopBar>
  );
}

function PaymentBody({
  payment,
  shop,
}: {
  readonly payment: Payment;
  readonly shop: ShopProfile;
}) {
  // A payment that settles while it is on screen returns to the terminal at once, announced by the banner there.
  const [openedSettled] = useState(payment.status !== "pending");
  const celebrating = payment.status === "paid" && !openedSettled;
  useEffect(() => {
    if (!celebrating) return;
    showPaidBanner({
      key: payment.id,
      title: copy.payment.paidTitle,
      amount: formatCzkValue(payment.amountCzk),
      unit: copy.czk,
      payerPubkey: payment.payerPubkey,
    });
    toTerminal();
  }, [celebrating, payment.amountCzk, payment.id, payment.payerPubkey]);

  if (celebrating) return null;
  return payment.status === "pending" ? (
    <OpenPayment payment={payment} shop={shop} />
  ) : (
    <SettledPayment payment={payment} />
  );
}

function OpenPayment({
  payment,
  shop,
}: {
  readonly payment: Payment;
  readonly shop: ShopProfile;
}) {
  const { payments } = useAppServices();
  // A shop without a bank account, or a payment reopened with its Bitcoin leg, opens on Bitcoin.
  const [leg, setLeg] = useState<Leg>(() =>
    shop.iban !== null && payment.bitcoin === null ? "bank" : "bitcoin",
  );
  const cancel = async () => {
    await payments.cancel(payment.id);
    toTerminal();
  };
  return (
    <Page testID="payment-screen">
      <Amount
        value={formatCzkValue(payment.amountCzk)}
        unit={copy.czk}
        size="md"
      />
      <SegmentedControl
        accessibilityLabel={copy.payment.method}
        value={leg}
        onValueChange={setLeg}
        options={[
          { value: "bank", label: copy.payment.bank, icon: "Landmark" },
          { value: "bitcoin", label: copy.payment.bitcoin, icon: "Bitcoin" },
        ]}
      />
      {leg === "bank" ? (
        <BankLeg payment={payment} shop={shop} />
      ) : (
        <BitcoinLeg payment={payment} />
      )}
      <Stack gap="$sm">
        {leg === "bank" && shop.iban !== null ? (
          <Button
            testID="payment-mark-paid"
            icon="Check"
            minHeight="$controlLg"
            onPress={() => void payments.markPaid(payment.id)}
          >
            {copy.payment.markPaid}
          </Button>
        ) : null}
        <Button
          testID="payment-cancel"
          variant="ghost"
          onPress={() => void cancel()}
        >
          {copy.payment.cancel}
        </Button>
      </Stack>
    </Page>
  );
}

function BankLeg({
  payment,
  shop,
}: {
  readonly payment: Payment;
  readonly shop: ShopProfile;
}) {
  const { copied, copy: copyPayload } = useCopied();
  const amount = formatCzkValue(payment.amountCzk);
  if (shop.iban === null) {
    return (
      <Stack gap="$lg">
        <Notice
          tone="accent"
          icon="Landmark"
          title={copy.payment.noAccountTitle}
          description={copy.payment.noAccountDescription}
          action={{
            label: copy.payment.openSettings,
            onPress: () => navigateTo("settings"),
          }}
        />
      </Stack>
    );
  }
  const spd = buildSpd({
    iban: shop.iban,
    amount: payment.amountCzk,
    variableSymbol: payment.vs,
    ...(shop.name === null ? {} : { recipientName: shop.name }),
  });
  return (
    <>
      <Stack alignItems="center" gap="$md">
        <QRCode
          testID="payment-bank-qr"
          badge="Landmark"
          size="lg"
          accessibilityLabel={copy.payment.bankQr(copy.czkAmount(amount))}
          value={spd}
          onPress={() => copyPayload(spd)}
        />
        {copied ? <Copied /> : null}
        <BankStatus payment={payment} iban={shop.iban} />
      </Stack>
      <Card>
        <DetailRows
          details={[
            { label: copy.payment.vs, value: payment.vs },
            { label: copy.payment.account, value: formatCzechIban(shop.iban) },
            ...(shop.name === null
              ? []
              : [{ label: copy.payment.recipient, value: shop.name }]),
          ]}
        />
      </Card>
    </>
  );
}

/** Under a MONETA account's QR: the bank watching for the transfer, or the offer to let it. */
function BankStatus({
  payment,
  iban,
}: {
  readonly payment: Payment;
  readonly iban: CzechIban;
}) {
  const connection = useMonetaConnection();
  if (!isMonetaIban(iban) || connection === undefined) return null;
  if (connection === null || connection.iban !== iban) {
    return (
      <Notice
        tone="accent"
        icon="ShieldCheck"
        title={copy.payment.monetaOfferTitle}
        description={copy.payment.monetaOfferDescription}
        action={{
          label: copy.payment.openSettings,
          onPress: () => navigateTo("settings"),
        }}
      />
    );
  }
  return <BankWatch payment={payment} />;
}

function BankWatch({ payment }: { readonly payment: Payment }) {
  const { bankPayments } = useAppServices();
  const [state, setState] = useState<BankWatchState>("watching");
  useEffect(
    () => bankPayments.watch(payment.id, setState),
    [bankPayments, payment.id],
  );
  if (state === "unauthorized") {
    return (
      <Notice
        tone="danger"
        title={copy.payment.bankTokenInvalid}
        description={copy.payment.bankTokenInvalidHint}
        action={{
          label: copy.payment.openSettings,
          onPress: () => navigateTo("settings"),
        }}
      />
    );
  }
  // Quiet on purpose: the QR code is what the customer and the merchant look at.
  return (
    <Row
      gap="$xs"
      alignItems="center"
      testID={
        state === "unreachable"
          ? "payment-bank-unreachable"
          : "payment-bank-waiting"
      }
    >
      {state === "watching" ? <Spinner color="$colorMuted" /> : null}
      <Text variant="caption" color="$colorMuted">
        {state === "unreachable"
          ? copy.payment.bankUnreachable
          : copy.payment.waiting}
      </Text>
    </Row>
  );
}

const failureTitles = {
  "rate-unavailable": copy.payment.rateUnavailable,
  "mint-unreachable": copy.payment.mintUnreachable,
} as const;

/** Asks for the payment's Bitcoin leg while it has no live one, e.g. after its Lightning quote expired. */
const useBitcoinRequest = (payment: Payment) => {
  const { payments } = useAppServices();
  const [failure, setFailure] = useState<BitcoinRequestFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const missing = payment.bitcoin?.quoteId == null;
  useEffect(() => {
    if (!missing) return;
    let current = true;
    void payments.requestBitcoin(payment.id).then((result) => {
      if (current) setFailure(result);
    });
    return () => {
      current = false;
    };
  }, [payments, missing, attempt, payment.id]);
  return {
    failure: missing ? failure : null,
    retry: () => {
      setFailure(null);
      setAttempt((count) => count + 1);
    },
  };
};

function BitcoinLeg({ payment }: { readonly payment: Payment }) {
  const { failure, retry } = useBitcoinRequest(payment);
  const modes = receiveQrModes(useBitcoinQrMode() ?? "universal");
  const [chosen, setChosen] = useState<ReceiveQrMode | null>(null);
  const mode = chosen ?? modes[0] ?? "universal";
  const { copied, copy: copyPayload } = useCopied();
  const leg = payment.bitcoin;
  const animatedFrame = useAnimatedQrFrame(
    mode === "animated-cashu" ? (leg?.paymentRequest ?? null) : null,
  );
  const amount = formatCzkValue(payment.amountCzk);

  if (failure?.reason === "below-minimum") {
    return (
      <Notice
        title={copy.payment.minimum(
          copy.czkAmount(formatCzkValue(failure.minimumCzk)),
        )}
        description={copy.payment.minimumHint}
      />
    );
  }
  if (failure) {
    return (
      <Notice
        tone="danger"
        title={failureTitles[failure.reason]}
        description={copy.payment.unavailableHint}
        action={{ label: copy.retry, onPress: retry }}
      />
    );
  }
  if (leg === null || leg.invoice === null) {
    return (
      <Stack
        alignItems="center"
        justifyContent="center"
        gap="$md"
        minHeight="$device"
        testID="payment-bitcoin-preparing"
      >
        <Spinner size="lg" />
        <Text color="$colorMuted">{copy.payment.preparing}</Text>
      </Stack>
    );
  }
  const { invoice } = leg;
  const payload =
    mode === "lightning"
      ? invoice
      : mode === "universal"
        ? buildBitcoinPaymentUri(invoice, leg.paymentRequest)
        : leg.paymentRequest;
  const qrValue =
    mode === "animated-cashu"
      ? (animatedFrame?.value ?? null)
      : // An uppercase invoice fits QR's alphanumeric mode, a coarser code for weak cameras.
        mode === "lightning"
        ? payload.toUpperCase()
        : payload;
  const next = modes[(modes.indexOf(mode) + 1) % modes.length] ?? mode;
  return (
    <Stack alignItems="center" gap="$md">
      {qrValue === null ? (
        <Stack alignItems="center" justifyContent="center" minHeight="$device">
          <Spinner size="lg" />
        </Stack>
      ) : (
        <QRCode
          testID="payment-bitcoin-qr"
          size="lg"
          accessibilityLabel={copy.payment.bitcoinQr(copy.czkAmount(amount))}
          value={qrValue}
          onPress={() => copyPayload(payload)}
        />
      )}
      {copied ? (
        <Copied />
      ) : (
        <Row gap="$xs" alignItems="center" testID="payment-waiting">
          <Spinner color="$colorMuted" />
          <Text variant="caption" color="$colorMuted">
            {copy.payment.waiting}
          </Text>
        </Row>
      )}
      <Button
        testID="payment-qr-mode"
        size="sm"
        variant="ghost"
        icon="Repeat"
        onPress={() => setChosen(next)}
      >
        {copy.payment.otherQr}
      </Button>
    </Stack>
  );
}

/** Copies a QR's payload and reports it for a moment. */
const useCopied = () => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: (text: string) => {
      void copyText(text).then((done) => {
        if (done) setCopied(true);
      });
    },
  };
};

function Copied() {
  return (
    <Row gap="$xs" alignItems="center" testID="payment-copied">
      <Icon name="Check" size="sm" color="$colorMuted" />
      <Text variant="caption" color="$colorMuted">
        {copy.payment.copied}
      </Text>
    </Row>
  );
}

function SettledPayment({ payment }: { readonly payment: Payment }) {
  return (
    <Page testID="payment-settled">
      <Stack alignItems="center" gap="$md" paddingVertical="$xl">
        <Amount value={formatCzkValue(payment.amountCzk)} unit={copy.czk} />
        <Pill
          tone={statusTones[payment.status]}
          label={copy.statuses[payment.status]}
        />
      </Stack>
      <Notice title={copy.payment.closed} />
      <Button variant="secondary" onPress={toTerminal}>
        {copy.payment.backToTerminal}
      </Button>
    </Page>
  );
}

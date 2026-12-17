import {
  Amount,
  Button,
  IconButton,
  Keypad,
  Notice,
  Stack,
  TopBar,
  useMedia,
} from "@linky-fit/ui";
import { useEffect, useRef, useState } from "react";
import { copy } from "../copy";
import {
  canRequestPayment,
  directTransferCzk,
  formatKeypadInput,
  keypadAmount,
  pressKeypadKey,
  withTip,
  type TipChoice,
} from "../domain";
import { formatCzkValue, formatWhole, numberSeparators } from "../format";
import { navigateTo } from "../platform/hashRoute";
import { paymentRoute } from "../routing";
import {
  useAppServices,
  useDirectTransfers,
  useOfferTips,
} from "../services/react";
import { showPaidBanner } from "../shell/paidBanner";
import { nowSeconds } from "../utils/time";
import { TipStep } from "./TipStep";

/** The amount keypad, full screen; on phones the menu at the top leads to the other sections, wide screens show the rail. */
export function TerminalScreen() {
  const { payments } = useAppServices();
  const { wide } = useMedia();
  // Tips are offered until the merchant turns them off, also before the setting is read.
  const offerTips = useOfferTips() !== false;
  const [input, setInput] = useState("");
  const [tipping, setTipping] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [failed, setFailed] = useState(false);
  const typing = input !== "";
  // On opening and on the first digit, so a rate gone stale while the terminal sat idle is refreshed.
  useEffect(() => {
    void payments.warmUpBitcoin();
  }, [payments, typing]);

  const request = async (tip: TipChoice) => {
    setRequesting(true);
    setFailed(false);
    try {
      const { amountCzk, tipCzk } = withTip(keypadAmount(input), tip);
      const payment = await payments.create(amountCzk, tipCzk);
      navigateTo(paymentRoute(payment.id));
    } catch (error) {
      console.warn("[fazole] payment not created", error);
      setFailed(true);
      setRequesting(false);
      setTipping(false);
    }
  };

  if (tipping) {
    return (
      <TipStep
        base={keypadAmount(input)}
        busy={requesting}
        onChoose={(tip) => void request(tip)}
        onBack={() => setTipping(false)}
      />
    );
  }

  return (
    <Stack flex={1} gap="$none" testID="terminal-screen">
      <TopBar
        trailing={
          wide ? undefined : (
            <IconButton
              testID="terminal-sections"
              icon="Menu"
              accessibilityLabel={copy.sections.history}
              onPress={() => navigateTo("history")}
            />
          )
        }
      />
      <Stack
        flex={1}
        width="100%"
        maxWidth="$sheetWidth"
        alignSelf="center"
        paddingHorizontal="$xl"
        paddingBottom="$xl"
        gap="$lg"
      >
        <Stack flex={1} justifyContent="center" minHeight="$hero">
          <Amount
            value={formatKeypadInput(input, numberSeparators)}
            unit={copy.czk}
            size="xl"
          />
        </Stack>
        {failed ? <Notice tone="danger" title={copy.terminal.failed} /> : null}
        <Keypad
          accessibilityLabel={copy.terminal.amount}
          decimal
          labels={{
            clear: copy.terminal.keypadClear,
            decimal: numberSeparators.decimal,
            delete: copy.terminal.keypadDelete,
          }}
          onKeyPress={(key) =>
            setInput((current) => pressKeypadKey(current, key))
          }
        />
        <Button
          testID="request-payment"
          icon="QrCode"
          minHeight="$controlLg"
          loading={requesting}
          disabled={!canRequestPayment(input)}
          onPress={() =>
            offerTips ? setTipping(true) : void request({ kind: "none" })
          }
        >
          {copy.terminal.request}
        </Button>
      </Stack>
      <DirectTransferNotice />
    </Stack>
  );
}

/** Announces a direct transfer that arrives while the terminal is open, in the payment banner. */
function DirectTransferNotice() {
  const [openedAtSec] = useState(nowSeconds);
  const [newest] = useDirectTransfers();
  const announcedRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      newest === undefined ||
      newest.receivedAtSec < openedAtSec ||
      announcedRef.current === newest.id
    ) {
      return;
    }
    announcedRef.current = newest.id;
    const czk = directTransferCzk(newest);
    showPaidBanner({
      key: newest.id,
      title: copy.terminal.directReceived,
      amount: czk === null ? formatWhole(newest.sats) : formatCzkValue(czk),
      unit: czk === null ? copy.sat : copy.czk,
      payerPubkey: newest.payerPubkey,
    });
  }, [newest, openedAtSec]);
  return null;
}

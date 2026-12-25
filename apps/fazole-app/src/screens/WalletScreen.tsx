import {
  Amount,
  Button,
  LoadingState,
  Notice,
  Pressable,
  Stack,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { copy } from "../copy";
import { satsToCzk, type ShopProfile } from "../domain";
import { formatCzkWholeValue, formatWhole } from "../format";
import {
  useArrivedSats,
  useCzkRate,
  useWalletBalance,
} from "../services/react";
import { CashSheet } from "./CashSheet";
import { Page } from "./Page";
import { WithdrawSheet } from "./WithdrawSheet";

/** How long a restore may hold the balance back before the screen shows what arrived so far. */
const SLOW_RESTORE_MS = 15_000;

export function WalletScreen({ shop }: { readonly shop: ShopProfile }) {
  const balances = useWalletBalance();
  const arrivedSats = useArrivedSats();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_RESTORE_MS);
    return () => clearTimeout(timer);
  }, []);
  const rate = useCzkRate();
  const [withdrawing, setWithdrawing] = useState(false);
  const [cash, setCash] = useState(false);
  const total = balances?.total ?? (slow ? arrivedSats : null);
  const czkPerBtc = rate.status === "ready" ? rate.czkPerBtc : null;
  // Starts in CZK on every visit, so a merchant never lands on sats unexpectedly.
  const [showSats, setShowSats] = useState(false);
  const czk = showSats ? null : czkPerBtc;
  const balance = total !== null && (
    <Amount
      value={
        czk === null
          ? formatWhole(total)
          : formatCzkWholeValue(satsToCzk(total, czk))
      }
      unit={czk === null ? copy.sat : copy.czk}
      caption={
        rate.status === "failed" ? copy.wallet.rateUnavailable : undefined
      }
    />
  );

  return (
    <Page title={copy.sections.wallet} testID="wallet-screen">
      <Stack alignItems="center" paddingVertical="$xxl">
        {total === null ? (
          <LoadingState label={copy.loading} />
        ) : czkPerBtc === null ? (
          balance
        ) : (
          <Pressable
            testID="wallet-balance"
            tooltip={copy.wallet.switchUnit}
            alignSelf="center"
            onPress={() => setShowSats((current) => !current)}
          >
            {balance}
          </Pressable>
        )}
      </Stack>
      {balances === null && slow ? (
        <Notice tone="warning" title={copy.wallet.stillRestoring} />
      ) : null}
      <Button
        testID="wallet-withdraw"
        icon="Send"
        minHeight="$controlLg"
        disabled={(balances?.spendable ?? 0) === 0}
        onPress={() => setWithdrawing(true)}
      >
        {copy.wallet.withdraw}
      </Button>
      <Button
        testID="wallet-cash"
        variant="secondary"
        icon="Banknote"
        minHeight="$controlLg"
        onPress={() => setCash(true)}
      >
        {copy.wallet.cash}
      </Button>
      <WithdrawSheet
        open={withdrawing}
        onOpenChange={setWithdrawing}
        spendable={balances?.spendable ?? 0}
        czkPerBtc={czkPerBtc}
      />
      <CashSheet open={cash} onOpenChange={setCash} shopName={shop.name} />
    </Page>
  );
}

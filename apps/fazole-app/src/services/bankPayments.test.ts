import { Result } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  czechAccountToIban,
  CzkAmount,
  parseCzechAccount,
  VariableSymbol,
  type BankAccount,
  type BankTransfer,
  type CzechIban,
} from "../domain";
import type { MonetaConnection } from "../storage/monetaSetting";
import {
  createBankPayments,
  type BankPayments,
  type BankWatchState,
} from "./bankPayments";
import type { MonetaApi, MonetaFailure } from "./monetaApi";
import { setup } from "./testing/fakes";

const ibanOf = (account: string): CzechIban => {
  const parsed = parseCzechAccount(account);
  if (Result.isFailure(parsed)) throw new Error(`invalid ${account}`);
  return czechAccountToIban(parsed.success);
};
const iban = ibanOf("2000145399/0600");
const token = "token-".padEnd(32, "0");
const shopAccount: BankAccount = { id: "acc-1", iban };

const transfer = (vs: string, czk: number): BankTransfer => ({
  id: `E-${vs}-${czk}`,
  amountCzk: CzkAmount.make(czk * 100),
  vs: VariableSymbol.make(vs),
});

const running: BankPayments[] = [];
afterEach(() => {
  for (const payments of running.splice(0)) payments.stop();
});

/** Bank payments over a scripted bank: `history` answers the n-th transactions call, `accounts` the accounts call. */
const bankPaymentsOver = ({
  accounts = Result.succeed([shopAccount]),
  history = () => Result.succeed([]),
  connected = true,
}: {
  readonly accounts?: Result.Result<readonly BankAccount[], MonetaFailure>;
  readonly history?: (
    call: number,
  ) => Result.Result<readonly BankTransfer[], MonetaFailure>;
  readonly connected?: boolean;
} = {}) => {
  const { ledger } = setup();
  let stored: MonetaConnection | null = connected
    ? { token, accountId: "acc-1", iban }
    : null;
  const calls: { readonly accountId: string; readonly fromDate: string }[] = [];
  const api: MonetaApi = {
    accounts: async () => accounts,
    transactions: async (_token, accountId, range) => {
      calls.push({ accountId, fromDate: range.fromDate });
      return history(calls.length);
    },
  };
  const bankPayments = createBankPayments({
    ledger,
    api,
    connection: async () => stored,
    saveConnection: async (connection) => {
      stored = connection;
    },
    shopIban: async () => iban,
    pollMs: 10,
    backoffMs: 30,
  });
  running.push(bankPayments);
  return { ledger, bankPayments, calls, connection: () => stored };
};

describe("connecting a token", () => {
  it("stores the token with the shop's account once the bank lists it", async () => {
    const { bankPayments, connection } = bankPaymentsOver({ connected: false });
    expect(await bankPayments.connect(`  ${token}\n`)).toEqual(
      Result.succeed({ token, accountId: "acc-1", iban }),
    );
    expect(connection()).toEqual({ token, accountId: "acc-1", iban });
    await bankPayments.disconnect();
    expect(connection()).toBeNull();
  });

  it("refuses a malformed token and one that sees another account", async () => {
    expect(
      await bankPaymentsOver({ connected: false }).bankPayments.connect("x y"),
    ).toEqual(Result.fail("invalid-token"));
    const elsewhere = bankPaymentsOver({
      connected: false,
      accounts: Result.succeed([
        { id: "x", iban: ibanOf("19-2000145399/0600") },
      ]),
    });
    expect(await elsewhere.bankPayments.connect(token)).toEqual(
      Result.fail("account-not-visible"),
    );
    expect(elsewhere.connection()).toBeNull();
  });
});

describe("watching a payment", () => {
  it("marks the payment paid by bank once a transfer with its symbol and amount shows up", async () => {
    let vs = "1";
    const { ledger, bankPayments, calls } = bankPaymentsOver({
      // Nothing, then a smaller transfer with the symbol, then the full one next to it.
      history: (call) =>
        Result.succeed(
          call === 1
            ? []
            : call === 2
              ? [transfer(vs, 99), transfer("777", 100)]
              : [transfer(vs, 99), transfer(vs, 100)],
        ),
    });
    const payment = await ledger.createPayment(CzkAmount.make(10_000));
    vs = payment.vs;
    const states: BankWatchState[] = [];
    const unwatch = bankPayments.watch(payment.id, (state) =>
      states.push(state),
    );
    await expect
      .poll(async () => (await ledger.payment(payment.id))?.status)
      .toBe("paid");
    unwatch();
    expect(await ledger.payment(payment.id)).toMatchObject({
      status: "paid",
      method: "bank",
    });
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls[0]?.accountId).toBe("acc-1");
    expect(new Set(states)).toEqual(new Set(["watching"]));
  });
});

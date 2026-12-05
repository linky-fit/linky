// @vitest-environment jsdom
import { Result } from "effect";
import { nip19 } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import {
  localStorageKv,
  withTabLockIfFree,
} from "../platform/browserStorage.web";
import { npubCashServersFromEnv } from "@linky-fit/linky-core/platform/appConfig";

const npubCashServers = npubCashServersFromEnv(undefined, undefined);
import type {
  AdoptPaidCashuQuote,
  ReadCashuTopupOperation,
  ReceiveCashuToken,
} from "@linky-fit/linky-core/state/linkshu/commands";
import {
  makeNpubCashAdoptingQuotes,
  makeNpubCashCommands,
  makeNpubCashSession,
} from "@linky-fit/linky-core/state/wallet/npubCash";
import type { OkPaymentEvent } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { makeWalletOps } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  Amount,
  CounterLockTimeout,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  OperationId,
  QuoteAlreadyIssued,
  QuoteId,
  QuoteInProgress,
  ReceiveDeferred,
  ReceiveReceipt,
  StoredOperation,
  TokenText,
  TopupReceipt,
  UnixSeconds,
} from "@linky-fit/linkshu";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import {
  LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX,
} from "@linky-fit/linky-core/utils/constants";
import {
  addToClaimInbox,
  readClaimInbox,
} from "@linky-fit/linky-core/utils/npubCashClaimInbox";

const makeLocalStorageKey = (prefix: string): string => `${prefix}.owner`;
const inboxKey = makeLocalStorageKey(
  LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX,
);
const mint = MintUrl.make("https://mint.example");
const claimed = "cashuBclaimedonce";
const operationId = OperationId.make("AQEBAQEBAQEBAQEBAQEBAQ");

const received = Result.succeed(
  new ReceiveReceipt({
    operationId,
    tokenText: TokenText.make("cashuBresigned"),
    mint,
    unit: CurrencyUnit.make("sat"),
    amount: Amount.make(21),
  }),
);

const waitedOutTheLock = Result.fail(
  new CounterLockTimeout({
    mint,
    unit: CurrencyUnit.make("sat"),
    keysetId: KeysetId.make("00ad268c4d1f5826"),
  }),
);

/** The claim server hands `tokens` out on the first request only. */
const stubClaimServer = (tokens: readonly string[]): void => {
  let handedOut = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!url.includes("/api/v1/claim"))
        return new Response(null, { status: 404 });
      const body = handedOut ? {} : { data: { tokens } };
      handedOut = true;
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
};

/** A claim server that never answers; aborting the request's signal fails it. */
const stubStalledClaimServer = (): { abort: () => void } => {
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const fail = (): void => reject(init.signal?.reason);
          if (init.signal?.aborted) fail();
          init.signal?.addEventListener("abort", fail);
        }),
    ),
  );
  return { abort: () => timeout.abort() };
};

const nsec = nip19.nsecEncode(createSecretKey(1));

/** One tab's npub.cash claim over its own session state. */
const renderClaim = async (
  receiveCashuToken: ReceiveCashuToken,
  pushToast: (message: string) => void = () => undefined,
  copyText: (value: string) => Promise<void> = async () => undefined,
) => {
  const commands = makeNpubCashCommands({
    adoptingQuotes: makeNpubCashAdoptingQuotes(
      localStorageKv,
      makeLocalStorageKey,
    ),
    allowTestMints: true,
    currentNpub: "npub-test",
    currentNsec: nsec,
    isWalletBusy: () => false,
    kv: localStorageKv,
    linkshu: {
      adoptPaidCashuQuote: vi.fn(),
      readCashuTopupOperation: async () => null,
      receiveCashuToken,
    },
    logPaymentEvent: () => undefined,
    writePaymentRow: async () => true,
    queuePaymentTelemetry: () => undefined,
    ops: makeWalletOps(() => {}),
    ownerKey: makeLocalStorageKey,
    servers: npubCashServers,
    session: makeNpubCashSession(),
    withTabLockIfFree,
  });
  const offers: string[] = [];
  const claim = async (): Promise<void> => {
    localStorage.removeItem(
      makeLocalStorageKey(
        LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
      ),
    );
    await commands.claim(
      { fast: false },
      {
        onReceived: () => undefined,
        onReceiveFailed: () => undefined,
        onUnsaved: (token) => {
          offers.push(token);
          pushToast("npubCashClaimUnsaved");
          void copyText(token);
        },
      },
    );
  };
  return { claim, offers, poll: claim, unmount: async () => undefined };
};

/** Claim server requests only; the upstream quote listing answers 404. */
const claimRequests = (): number =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).includes("/api/v1/claim")).length;

const inbox = (): readonly string[] => readClaimInbox(localStorageKv, inboxKey);

/** Web Locks shared by every tab rendered in this document. */
const stubWebLocks = (): void => {
  const held = new Set<string>();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      query: async () => ({ held: [], pending: [] }),
      request: async (
        name: string,
        _options: { ifAvailable: true },
        callback: (lock: { name: string } | null) => Promise<void> | undefined,
      ) => {
        if (held.has(name)) return callback(null);
        held.add(name);
        try {
          return await callback({ name });
        } finally {
          held.delete(name);
        }
      },
    },
  });
};

/** Storage that keeps small records, like the claim lock, but not the inbox. */
const refuseInboxWrites = (): void => {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    if (key.startsWith(inboxKey)) {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    }
    setItem.call(this, key, value);
  });
};

describe("npub.cash claim", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: undefined,
    });
  });

  it("polls in one tab at a time, holding a Web Lock", async () => {
    stubWebLocks();
    stubClaimServer([claimed]);
    let finishReceive = (): void => undefined;
    const receive = vi.fn<ReceiveCashuToken>(
      () =>
        new Promise((resolve) => {
          finishReceive = () => resolve(received);
        }),
    );
    const tabA = await renderClaim(receive);
    const tabB = await renderClaim(receive);

    const pollA = tabA.claim();
    await tabB.claim();
    expect(claimRequests()).toBe(1);
    expect(
      localStorage.getItem(
        makeLocalStorageKey(LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX),
      ),
    ).toBeNull();

    await vi.waitFor(() => expect(receive).toHaveBeenCalledOnce());
    finishReceive();
    await pollA;
    expect(inbox()).toEqual([]);
    await tabA.unmount();
    await tabB.unmount();
  });

  it("keeps a token npub.cash hands out once while its receive cannot get its turn, and receives it on a later poll", async () => {
    stubClaimServer([claimed]);
    const receive = vi
      .fn<ReceiveCashuToken>()
      .mockResolvedValueOnce(waitedOutTheLock)
      .mockResolvedValueOnce(received);
    const { poll, unmount } = await renderClaim(receive);

    await poll();
    expect(inbox()).toEqual([claimed]);

    await poll();
    expect(receive.mock.calls.map(([text]) => text)).toEqual([
      claimed,
      claimed,
    ]);
    expect(inbox()).toEqual([]);
    await unmount();
  });

  it("receives a token a closed tab claimed but never received", async () => {
    stubClaimServer([]);
    addToClaimInbox(localStorageKv, inboxKey, [claimed]);
    const receive = vi.fn<ReceiveCashuToken>().mockResolvedValue(received);
    const { poll, unmount } = await renderClaim(receive);

    await poll();

    expect(receive).toHaveBeenCalledWith(claimed, { automatic: true });
    expect(inbox()).toEqual([]);
    await unmount();
  });

  it("receives saved tokens before asking the claim server, and gives up on a claim request that stalls", async () => {
    stubWebLocks();
    const server = stubStalledClaimServer();
    addToClaimInbox(localStorageKv, inboxKey, [claimed]);
    const receive = vi.fn<ReceiveCashuToken>().mockResolvedValue(received);
    const tabA = await renderClaim(receive);
    const tabB = await renderClaim(receive);

    const pollA = tabA.claim();
    await vi.waitFor(() => expect(claimRequests()).toBe(1));
    expect(receive.mock.calls.map(([text]) => text)).toEqual([claimed]);
    expect(inbox()).toEqual([]);
    expect(AbortSignal.timeout).toHaveBeenCalledWith(15_000);

    server.abort();
    await pollA;
    await tabB.claim();
    expect(claimRequests()).toBe(2);
    await tabA.unmount();
    await tabB.unmount();
  });

  it("lets go of a token linkshu keeps as a deferral", async () => {
    stubClaimServer([claimed]);
    const receive = vi
      .fn<ReceiveCashuToken>()
      .mockResolvedValue(
        Result.fail(
          new ReceiveDeferred({ mint, operationId, amount: Amount.make(21) }),
        ),
      );
    const { poll, unmount } = await renderClaim(receive);

    await poll();

    expect(inbox()).toEqual([]);
    await unmount();
  });

  it("receives a claimed token at once when storage refuses the inbox", async () => {
    refuseInboxWrites();
    stubClaimServer([claimed]);
    const receive = vi.fn<ReceiveCashuToken>().mockResolvedValue(received);
    const pushToast = vi.fn();
    const { poll, unmount } = await renderClaim(receive, pushToast);

    await poll();

    expect(receive.mock.calls.map(([text]) => text)).toEqual([claimed]);
    expect(inbox()).toEqual([]);
    expect(pushToast).not.toHaveBeenCalled();
    await unmount();
  });

  it("offers to copy a token storage refused only once while its receive keeps waiting", async () => {
    refuseInboxWrites();
    stubClaimServer([claimed]);
    const receive = vi
      .fn<ReceiveCashuToken>()
      .mockResolvedValue(waitedOutTheLock);
    const pushToast = vi.fn();
    const { poll, unmount } = await renderClaim(receive, pushToast);

    await poll();
    await poll();
    await poll();

    expect(receive).toHaveBeenCalledTimes(3);
    expect(pushToast).toHaveBeenCalledOnce();
    await unmount();
  });

  it("offers to copy a claimed token storage refused while its receive cannot get its turn, and receives it on a later poll", async () => {
    refuseInboxWrites();
    stubClaimServer([claimed]);
    const receive = vi
      .fn<ReceiveCashuToken>()
      .mockResolvedValueOnce(waitedOutTheLock)
      .mockResolvedValueOnce(received);
    const pushToast = vi.fn<(message: string) => void>();
    const copyText = vi.fn(async () => undefined);
    const { offers, poll, unmount } = await renderClaim(
      receive,
      pushToast,
      copyText,
    );

    await poll();
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(offers).toEqual([claimed]);
    expect(copyText).toHaveBeenCalledWith(claimed);

    await poll();
    expect(receive.mock.calls.map(([text]) => text)).toEqual([
      claimed,
      claimed,
    ]);
    expect(pushToast).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("reports a received payment, records it and skips claims while the wallet is busy", async () => {
    stubClaimServer([claimed]);
    const logPaymentEvent = vi.fn();
    const onReceived = vi.fn();
    let busy = true;
    const commands = makeNpubCashCommands({
      adoptingQuotes: makeNpubCashAdoptingQuotes(
        localStorageKv,
        makeLocalStorageKey,
      ),
      allowTestMints: true,
      currentNpub: "npub-test",
      currentNsec: nsec,
      isWalletBusy: () => busy,
      kv: localStorageKv,
      linkshu: {
        adoptPaidCashuQuote: vi.fn(),
        readCashuTopupOperation: async () => null,
        receiveCashuToken: vi
          .fn<ReceiveCashuToken>()
          .mockResolvedValue(received),
      },
      logPaymentEvent,
      writePaymentRow: async () => true,
      queuePaymentTelemetry: () => undefined,
      ops: makeWalletOps(() => {}),
      ownerKey: makeLocalStorageKey,
      servers: npubCashServers,
      session: makeNpubCashSession(),
      withTabLockIfFree,
    });
    const events = {
      onReceived,
      onReceiveFailed: () => undefined,
      onUnsaved: () => undefined,
    };

    await commands.claim({ fast: false }, events);
    expect(fetch).not.toHaveBeenCalled();

    busy = false;
    await commands.claim({ fast: false }, events);

    expect(onReceived).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 21,
        method: "cashu_receive",
        knownTokens: [claimed, "cashuBresigned"],
      }),
    );
    expect(logPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: "in",
        paymentType: "received_lightning",
        phase: "receive",
        status: "ok",
      }),
    );
  });

  it("lists paid quotes on both hosts and tells the v1 claim this client sweeps them", async () => {
    stubClaimServer([]);
    const { claim } = await renderClaim(vi.fn<ReceiveCashuToken>());

    await claim();

    const calls = vi.mocked(fetch).mock.calls;
    const listed = calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname === "/api/v2/wallet/quotes")
      .map((url) => url.origin);
    expect(listed).toEqual(["https://npub.linky.fit", "https://npub.cash"]);
    const v1Claim = calls.find(([url]) =>
      String(url).endsWith("/api/v1/claim"),
    );
    expect(v1Claim?.[1]?.headers).toMatchObject({ "X-Linky-Client": "v2" });
  });

  it("leaves a paid quote another call is minting for a later sweep, which records its receipt", async () => {
    stubUpstreamQuote();
    const adoptPaidCashuQuote = vi
      .fn<AdoptPaidCashuQuote>()
      .mockResolvedValueOnce(quoteInProgress)
      .mockResolvedValue(
        Result.succeed(
          new TopupReceipt({
            operationId,
            tokenText: TokenText.make("cashuBminted"),
            mint,
            amount: Amount.make(21),
            quoteId: QuoteId.make(upstreamQuote.quoteId),
          }),
        ),
      );
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote,
      readCashuTopupOperation: async () => null,
    });

    await sweep();
    expect(adoptPaidCashuQuote).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).not.toHaveBeenCalled();

    await sweep();
    expect(adoptPaidCashuQuote).toHaveBeenCalledTimes(2);
    expect(writePaymentRow).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "ok",
        method: "lightning_address",
        amount: 21,
      }),
    );
    expect(onReceived).toHaveBeenCalledTimes(1);
  });

  it("records a paid quote a topup resume minted before the sweep once, as a lightning-address receipt", async () => {
    stubUpstreamQuote();
    const adoptPaidCashuQuote = vi
      .fn<AdoptPaidCashuQuote>()
      .mockResolvedValueOnce(quoteInProgress)
      .mockResolvedValue(
        Result.fail(
          new QuoteAlreadyIssued({
            quoteId: QuoteId.make(upstreamQuote.quoteId),
            mint,
          }),
        ),
      );
    const readCashuTopupOperation = vi.fn<ReadCashuTopupOperation>(
      async () => mintedTopup,
    );
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote,
      readCashuTopupOperation,
    });

    await sweep();
    expect(writePaymentRow).not.toHaveBeenCalled();

    await sweep();
    await sweep();
    expect(adoptPaidCashuQuote).toHaveBeenCalledTimes(2);
    expect(writePaymentRow).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "ok",
        method: "lightning_address",
        amount: 21,
        mint,
      }),
    );
    expect(onReceived).toHaveBeenCalledTimes(1);
    expect(onReceived).toHaveBeenCalledWith(
      expect.objectContaining({ operationId, method: "lightning_address" }),
    );
  });

  it("reports a receipt once when the app exits between reporting it and the ledger write", async () => {
    stubUpstreamQuote();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ledgerKey = makeLocalStorageKey(
      LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX,
    );
    const exitingKv: KeyValuePort = {
      ...localStorageKv,
      setItem: (key, value) => {
        if (key === ledgerKey) throw new Error("the app exited");
        localStorageKv.setItem(key, value);
      },
    };
    const beforeExit = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(adoptedTopup),
        readCashuTopupOperation: async () => null,
      },
      exitingKv,
    );
    await beforeExit.sweep();
    expect(beforeExit.onReceived).toHaveBeenCalledTimes(1);

    const adoptAfterRestart = vi
      .fn<AdoptPaidCashuQuote>()
      .mockResolvedValue(alreadyIssued);
    const afterRestart = makeQuoteSweep({
      adoptPaidCashuQuote: adoptAfterRestart,
      readCashuTopupOperation: async () => mintedTopup,
    });
    await afterRestart.sweep();
    await afterRestart.sweep();

    expect(adoptAfterRestart).not.toHaveBeenCalled();
    expect(afterRestart.writePaymentRow).not.toHaveBeenCalled();
    expect(afterRestart.onReceived).not.toHaveBeenCalled();
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("reports an uncontended receipt once, its row written before the mark and the mark before the announcement, and keeps no mark once settled", async () => {
    stubUpstreamQuote();
    const adoptPaidCashuQuote = vi
      .fn<AdoptPaidCashuQuote>()
      .mockResolvedValue(adoptedTopup);
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote,
      readCashuTopupOperation: async () => null,
    });
    const marks = makeNpubCashAdoptingQuotes(
      localStorageKv,
      makeLocalStorageKey,
    );
    writePaymentRow.mockImplementation(async () => {
      expect(marks.isReported(mint, upstreamQuote.quoteId)).toBe(false);
      return true;
    });
    onReceived.mockImplementation(() =>
      expect(marks.isReported(mint, upstreamQuote.quoteId)).toBe(true),
    );

    await sweep();
    await sweep();

    expect(adoptPaidCashuQuote).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok", method: "lightning_address" }),
    );
    expect(onReceived).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("writes one history row and announces once when the app exits after the row and before the mark", async () => {
    stubUpstreamQuote();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const rows = new Map<string, OkPaymentEvent>();
    const beforeExit = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(adoptedTopup),
        readCashuTopupOperation: async () => null,
      },
      localStorageKv,
      rows,
    );
    beforeExit.writePaymentRow.mockImplementation(async (event) => {
      rows.set(event.transactionId, event);
      throw new Error("the app exited");
    });
    await beforeExit.sweep();
    expect(rows.size).toBe(1);
    expect(beforeExit.onReceived).not.toHaveBeenCalled();

    // The restarted sweep finds the quote minted by the run that exited.
    const afterRestart = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(alreadyIssued),
        readCashuTopupOperation: async () => mintedTopup,
      },
      localStorageKv,
      rows,
    );
    await afterRestart.sweep();
    await afterRestart.sweep();

    expect(rows.size).toBe(1);
    expect(afterRestart.onReceived).toHaveBeenCalledTimes(1);
    expect(afterRestart.queuePaymentTelemetry).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("leaves a quote whose history row failed unreported, and the next sweep writes the row and announces once", async () => {
    stubUpstreamQuote();
    const rows = new Map<string, OkPaymentEvent>();
    const failing = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(adoptedTopup),
        readCashuTopupOperation: async () => null,
      },
      localStorageKv,
      rows,
    );
    failing.writePaymentRow.mockResolvedValue(false);
    await failing.sweep();

    expect(failing.onReceived).not.toHaveBeenCalled();
    expect(failing.queuePaymentTelemetry).not.toHaveBeenCalled();
    expect(
      makeNpubCashAdoptingQuotes(
        localStorageKv,
        makeLocalStorageKey,
      ).isReported(mint, upstreamQuote.quoteId),
    ).toBe(false);

    const next = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(alreadyIssued),
        readCashuTopupOperation: async () => mintedTopup,
      },
      localStorageKv,
      rows,
    );
    await next.sweep();
    await next.sweep();

    expect(rows.size).toBe(1);
    expect(next.writePaymentRow).toHaveBeenCalledTimes(1);
    expect(next.onReceived).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("keeps the history row and repeats nothing when the app exits after the mark and before the announcement", async () => {
    stubUpstreamQuote();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const rows = new Map<string, OkPaymentEvent>();
    const beforeExit = makeQuoteSweep(
      {
        adoptPaidCashuQuote: vi
          .fn<AdoptPaidCashuQuote>()
          .mockResolvedValue(adoptedTopup),
        readCashuTopupOperation: async () => null,
      },
      localStorageKv,
      rows,
    );
    beforeExit.queuePaymentTelemetry.mockImplementation(() => {
      throw new Error("the app exited");
    });
    await beforeExit.sweep();
    expect(beforeExit.onReceived).not.toHaveBeenCalled();

    const adoptAfterRestart = vi
      .fn<AdoptPaidCashuQuote>()
      .mockResolvedValue(alreadyIssued);
    const afterRestart = makeQuoteSweep(
      {
        adoptPaidCashuQuote: adoptAfterRestart,
        readCashuTopupOperation: async () => mintedTopup,
      },
      localStorageKv,
      rows,
    );
    await afterRestart.sweep();

    expect(rows.size).toBe(1);
    expect(adoptAfterRestart).not.toHaveBeenCalled();
    expect(afterRestart.writePaymentRow).not.toHaveBeenCalled();
    expect(afterRestart.onReceived).not.toHaveBeenCalled();
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("reports a quote a resume mints long after its mark's quote expired", async () => {
    stubUpstreamQuote();
    // An earlier sweep started on the quote and never heard back.
    makeNpubCashAdoptingQuotes(localStorageKv, makeLocalStorageKey).start({
      quoteId: upstreamQuote.quoteId,
      mint,
      amountSat: 21,
      invoice: upstreamQuote.request,
      paidAt: upstreamQuote.paidAt,
      expiresAt: Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60,
      locked: false,
    });
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote: vi
        .fn<AdoptPaidCashuQuote>()
        .mockResolvedValue(alreadyIssued),
      readCashuTopupOperation: async () => mintedTopup,
    });

    await sweep();

    expect(writePaymentRow).toHaveBeenCalledTimes(1);
    expect(onReceived).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("settles without recording a paid quote this device minted before the sweep started on it", async () => {
    stubUpstreamQuote();
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote: vi
        .fn<AdoptPaidCashuQuote>()
        .mockResolvedValue(alreadyIssued),
      readCashuTopupOperation: async () => mintedTopup,
    });

    await sweep();

    expect(writePaymentRow).not.toHaveBeenCalled();
    expect(onReceived).not.toHaveBeenCalled();
    expect(localStorage.getItem(adoptingKey)).toBeNull();
  });

  it("settles a paid quote another wallet minted without recording it", async () => {
    stubUpstreamQuote();
    const adoptPaidCashuQuote = vi.fn<AdoptPaidCashuQuote>(async () =>
      Result.fail(
        new QuoteAlreadyIssued({
          quoteId: QuoteId.make(upstreamQuote.quoteId),
          mint,
        }),
      ),
    );
    const { writePaymentRow, onReceived, sweep } = makeQuoteSweep({
      adoptPaidCashuQuote,
      readCashuTopupOperation: async () => null,
    });

    await sweep();
    await sweep();

    expect(adoptPaidCashuQuote).toHaveBeenCalledTimes(1);
    expect(writePaymentRow).not.toHaveBeenCalled();
    expect(onReceived).not.toHaveBeenCalled();
  });
});

const upstreamQuote = {
  quoteId: "upstream-quote-1",
  mintUrl: mint,
  amount: 21,
  request: "lnbc210n1upstream",
  paidAt: 1_700_000_000,
  state: "PAID",
};

const adoptingKey = makeLocalStorageKey(
  LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX,
);

const adoptedTopup = Result.succeed(
  new TopupReceipt({
    operationId,
    tokenText: TokenText.make("cashuBminted"),
    mint,
    amount: Amount.make(21),
    quoteId: QuoteId.make(upstreamQuote.quoteId),
  }),
);

const alreadyIssued = Result.fail(
  new QuoteAlreadyIssued({
    quoteId: QuoteId.make(upstreamQuote.quoteId),
    mint,
  }),
);

const quoteInProgress = Result.fail(
  new QuoteInProgress({ quoteId: QuoteId.make(upstreamQuote.quoteId), mint }),
);

const mintedTopup = new StoredOperation({
  id: operationId,
  kind: "topup",
  status: "done",
  mint,
  unit: CurrencyUnit.make("sat"),
  keysetId: null,
  amount: Amount.make(21),
  feeReserve: null,
  inputsTotal: null,
  quoteId: QuoteId.make(upstreamQuote.quoteId),
  invoice: null,
  sourceMint: null,
  counter: 0,
  locked: false,
  expiresAt: null,
  createdAt: UnixSeconds.make(1_700_000_000),
  tokenText: null,
  error: null,
});

/** Linky's npub.cash server lists one paid quote; npub.cash lists none. */
const stubUpstreamQuote = (): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const { origin, pathname } = new URL(url);
      if (pathname !== "/api/v2/wallet/quotes")
        return new Response("{}", { status: 200 });
      const quotes =
        origin === npubCashServers.serverUrl ? [upstreamQuote] : [];
      return new Response(JSON.stringify({ data: { quotes } }), {
        status: 200,
      });
    }),
  );
};

/**
 * One run of the app's paid-quote sweep over `kv`, run past its poll interval
 * each time. `rows` stands in for the transaction table, which keeps one row
 * per transaction id.
 */
const makeQuoteSweep = (
  linkshu: {
    readonly adoptPaidCashuQuote: AdoptPaidCashuQuote;
    readonly readCashuTopupOperation: ReadCashuTopupOperation;
  },
  kv: KeyValuePort = localStorageKv,
  rows: Map<string, OkPaymentEvent> = new Map(),
) => {
  const logPaymentEvent = vi.fn();
  const writePaymentRow = vi.fn(async (event: OkPaymentEvent) => {
    rows.set(event.transactionId, event);
    return true;
  });
  const queuePaymentTelemetry = vi.fn();
  const onReceived = vi.fn();
  const commands = makeNpubCashCommands({
    adoptingQuotes: makeNpubCashAdoptingQuotes(kv, makeLocalStorageKey),
    allowTestMints: true,
    currentNpub: "npub-test",
    currentNsec: nsec,
    isWalletBusy: () => false,
    kv,
    linkshu: { ...linkshu, receiveCashuToken: vi.fn<ReceiveCashuToken>() },
    logPaymentEvent,
    writePaymentRow,
    queuePaymentTelemetry,
    ops: makeWalletOps(() => {}),
    ownerKey: makeLocalStorageKey,
    servers: npubCashServers,
    session: makeNpubCashSession(),
    withTabLockIfFree,
  });
  const sweep = () => {
    localStorage.removeItem(
      makeLocalStorageKey(
        LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
      ),
    );
    return commands.claim(
      { fast: false },
      {
        onReceived,
        onReceiveFailed: () => undefined,
        onUnsaved: () => undefined,
      },
    );
  };
  return {
    logPaymentEvent,
    onReceived,
    queuePaymentTelemetry,
    rows,
    sweep,
    writePaymentRow,
  };
};

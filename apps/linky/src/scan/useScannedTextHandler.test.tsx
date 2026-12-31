import { installDistribution } from "@linky-fit/linky-core/platform/features";
import type { LightningInvoicePayment } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { encode } from "cbor-x";
import { bech32 } from "@scure/base";
import { Effect } from "effect";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { LnurlAuthPreview } from "@linky-fit/linkshu";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { SiteLoginRequest } from "@linky-fit/linky-core/lib/siteLogin";
import {
  useScannedTextHandler as useCoreScannedTextHandler,
  type UseScannedTextHandlerParams,
} from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { MAINNET_ADDRESS } from "@linky-fit/linky-core/testing/onchainTransfers";
import { appConfig } from "../platform/config";

/** The handler on the app's LNURL proxy, as WalletSync wires it; `walletNavigation`'s tests cover the screens its destinations open. */
const useScannedTextHandler = <TContact extends ContactRowLike>(
  params: Omit<UseScannedTextHandlerParams<TContact>, "lnurlProxyOrigin">,
) =>
  useCoreScannedTextHandler({
    ...params,
    lnurlProxyOrigin: appConfig.lnurlProxyOrigin,
  });
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";

const K1 = "b".repeat(64);
const LOGIN_URL = `https://example.com/lnurl-auth?tag=login&k1=${K1}&action=login`;

const encodeLnurl = (url: string): string => {
  const bytes = new TextEncoder().encode(url);
  return bech32.encode("lnurl", bech32.toWords(bytes), 2000).toUpperCase();
};

type ScannedTextHandler = ReturnType<typeof useScannedTextHandler>;

const unmounts: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
  installDistribution("unknown");
  vi.restoreAllMocks();
});

const translateToKey: Translate = (key) => key;

type ScanParams = Parameters<typeof useScannedTextHandler>[0];

const setup = async ({
  autoPayLimit = 0,
  canPayFromHeldMint = true,
  onchainSendEnabled = true,
  scanEntryPoint = null,
}: {
  autoPayLimit?: number;
  canPayFromHeldMint?: boolean;
  onchainSendEnabled?: boolean;
  scanEntryPoint?: ScanParams["scanEntryPoint"];
} = {}) => {
  const requestLnurlAuthConfirmation = vi.fn<(p: LnurlAuthPreview) => void>();
  const requestLnurlWithdrawConfirmation = vi.fn();
  const requestSiteLoginConfirmation = vi
    .fn<(login: SiteLoginRequest) => Promise<void>>()
    .mockResolvedValue(undefined);
  const requestAppConnection = vi.fn<ScanParams["requestAppConnection"]>();
  const requestLinkauthLogin = vi
    .fn<(link: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const payCashuPaymentRequest = vi
    .fn<(request: CashuPaymentRequestMessageInfo) => Promise<void>>()
    .mockResolvedValue(undefined);
  const canPayCashuRequest = vi
    .fn<(request: CashuPaymentRequestMessageInfo) => boolean>()
    .mockReturnValue(canPayFromHeldMint);
  const payLightningInvoiceWithCashu = vi
    .fn<(invoice: string) => Promise<LightningInvoicePayment>>()
    .mockResolvedValue("paid");
  const requestLightningInvoiceConfirmation = vi.fn();
  const saveCashuFromText = vi
    .fn<ScanParams["saveCashuFromText"]>()
    .mockResolvedValue(undefined);
  const insertContact = vi.fn<ScanParams["contactsRepository"]["insert"]>(
    () => Effect.void,
  );
  const setStatus = vi.fn<ScanParams["setStatus"]>();
  const navigate = vi.fn<ScanParams["navigate"]>();
  const handlerRef: { current: ScannedTextHandler | null } = { current: null };

  const Probe = (): null => {
    const handle = useScannedTextHandler({
      canPayCashuRequest,
      closeScan: () => undefined,
      contacts: [],
      contactsRepository: { insert: insertContact },
      currentNpub: null,
      extractCashuTokenFromText: (text) =>
        text.startsWith("cashu") ? text : null,
      lightningInvoiceAutoPayLimit: autoPayLimit,
      navigate,
      onchainSendEnabled,
      onContactIdentifierScanned: null,
      openSavedContact: () => {},
      payCashuPaymentRequest,
      payLightningInvoiceWithCashu,
      requestLightningInvoiceConfirmation,
      requestLnurlAuthConfirmation,
      requestLnurlWithdrawConfirmation,
      requestAppConnection,
      requestLinkauthLogin,
      requestSiteLoginConfirmation,
      saveCashuFromText,
      scanAcceptsBankPayment: scanEntryPoint === "send",
      scanEntryPoint,
      setStatus,
      t: translateToKey,
    });

    React.useEffect(() => {
      handlerRef.current = handle;
    });
    return null;
  };

  const rendered = await renderIntoDocument(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Probe />
    </RegistryContext.Provider>,
  );
  unmounts.push(rendered.unmount);

  return {
    handle: async (
      text: string,
      entryPoint?: Parameters<ScannedTextHandler>[1],
    ) => {
      const handle = handlerRef.current;
      if (!handle) throw new Error("scan handler did not mount");
      await act(async () => handle(text, entryPoint));
    },
    insertContact,
    navigate,
    saveCashuFromText,
    setStatus,
    canPayCashuRequest,
    payCashuPaymentRequest,
    payLightningInvoiceWithCashu,
    requestLightningInvoiceConfirmation,
    requestLnurlAuthConfirmation,
    requestLnurlWithdrawConfirmation,
    requestAppConnection,
    requestLinkauthLogin,
    requestSiteLoginConfirmation,
  };
};

const lightningInvoice = (amount: number | null) =>
  bech32.encode(
    amount === null ? "lnbc" : `lnbc${amount * 10}n`,
    new Array<number>(111).fill(0),
    5000,
  );

const cashuRequest = (amount: number) =>
  `creqA${encodeBase64Url(
    encode({
      a: amount,
      u: "sat",
      t: [{ t: "post", a: "https://pay.example/request" }],
    }),
  )}`;

describe("scanned bitcoin addresses", () => {
  it("only opens a send when new transfers are available", async () => {
    const uri = `bitcoin:${MAINNET_ADDRESS}?amount=0.001`;
    const disabled = await setup({ onchainSendEnabled: false });
    await disabled.handle(MAINNET_ADDRESS);
    await disabled.handle(uri);
    expect(disabled.navigate).not.toHaveBeenCalled();
    expect(disabled.setStatus).toHaveBeenCalledWith(
      "scanUnsupportedBitcoinUri",
    );

    const enabled = await setup();
    await enabled.handle(uri);
    expect(enabled.navigate).toHaveBeenCalledWith({
      route: "onchainSend",
      payoutAddress: MAINNET_ADDRESS,
      amount: 100_000,
    });
  });

  it("still handles Lightning and Cashu options when new transfers are unavailable", async () => {
    const scan = await setup({ onchainSendEnabled: false, autoPayLimit: 100 });
    const invoice = lightningInvoice(50);
    await scan.handle(`bitcoin:${MAINNET_ADDRESS}?lightning=${invoice}`);
    await scan.handle(`bitcoin:${MAINNET_ADDRESS}?creq=${cashuRequest(50)}`);
    expect(scan.payLightningInvoiceWithCashu).toHaveBeenCalledExactlyOnceWith(
      invoice,
    );
    expect(scan.payCashuPaymentRequest).toHaveBeenCalledTimes(1);
    expect(scan.navigate).not.toHaveBeenCalled();
  });
});

it.each(["appStore", "unknown"] as const)(
  "handles a bank QR on %s",
  async (source) => {
    installDistribution(source);
    const scan = await setup({ scanEntryPoint: "send" });
    const spdPayload = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK";
    await scan.handle(spdPayload);
    if (source !== "unknown") {
      expect(scan.navigate).toHaveBeenCalledWith({
        route: "bankPayment",
        spdPayload,
      });
    } else {
      expect(scan.navigate).not.toHaveBeenCalled();
    }
  },
);

describe("scanned LNURL-auth targets", () => {
  it("confirms a login without probing it as a withdraw target", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const scan = await setup();

    await scan.handle(encodeLnurl(LOGIN_URL));

    expect(scan.requestLnurlAuthConfirmation).toHaveBeenCalledWith({
      action: "login",
      domain: "example.com",
      k1: K1,
      requestUrl: LOGIN_URL,
    });
    expect(scan.requestLnurlWithdrawConfirmation).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("scanned nostrconnect:// links", () => {
  const link = (perms: string) =>
    `nostrconnect://${makeIdentity().pubkey}?relay=wss%3A%2F%2Frelay.example.com&secret=s3cret&url=https%3A%2F%2Fexample.com&perms=${encodeURIComponent(perms)}`;

  it.each(["sign_event:24139", "sign_event:24138,sign_event:24139"])(
    "keeps a link asking for %s with the one-shot site login",
    async (perms) => {
      const scan = await setup();
      await scan.handle(link(perms));
      expect(scan.requestSiteLoginConfirmation).toHaveBeenCalledOnce();
      expect(scan.requestAppConnection).not.toHaveBeenCalled();
    },
  );

  it.each(["", "sign_event:1,nip44_decrypt"])(
    "offers to connect the app behind any other link (%s)",
    async (perms) => {
      const scan = await setup();
      await scan.handle(link(perms));
      expect(scan.requestAppConnection).toHaveBeenCalledOnce();
      expect(scan.requestSiteLoginConfirmation).not.toHaveBeenCalled();
    },
  );
});

describe("scanned Cashu requests", () => {
  it.each([
    ["a Cashu payment request", cashuRequest(50)],
    ["a Lightning invoice", lightningInvoice(50)],
  ])(
    "rejects %s when called with a receive entry-point override",
    async (_, payload) => {
      const scan = await setup({ autoPayLimit: 1000, scanEntryPoint: null });
      await scan.handle(payload, "receive");

      expect(scan.setStatus).toHaveBeenCalledWith(
        "scanReceiveUnsupportedPayment",
      );
      expect(scan.payCashuPaymentRequest).not.toHaveBeenCalled();
      expect(scan.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
    },
  );
});

describe("scanned Lightning auto-pay", () => {
  it.each([1000, 1001, null])(
    "keeps the existing policy for %s sats",
    async (amount) => {
      const scan = await setup({ autoPayLimit: 1000 });
      const invoice = lightningInvoice(amount);
      await scan.handle(invoice);

      if (amount === null) {
        expect(scan.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
        expect(scan.requestLightningInvoiceConfirmation).not.toHaveBeenCalled();
        expect(scan.navigate).toHaveBeenCalledWith({
          route: "lnInvoicePay",
          invoice,
        });
      } else if (amount <= 1000) {
        expect(
          scan.payLightningInvoiceWithCashu,
        ).toHaveBeenCalledExactlyOnceWith(invoice);
        expect(scan.requestLightningInvoiceConfirmation).not.toHaveBeenCalled();
      } else {
        expect(scan.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
        expect(
          scan.requestLightningInvoiceConfirmation,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ invoice, amountSat: amount }),
        );
      }
      expect(scan.payCashuPaymentRequest).not.toHaveBeenCalled();
    },
  );
});

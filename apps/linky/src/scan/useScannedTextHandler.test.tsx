import type { LnurlAuthPreview } from "@linky-fit/linkshu";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import type { SiteLoginRequest } from "@linky-fit/linky-core/lib/siteLogin";
import {
  useScannedTextHandler as useCoreScannedTextHandler,
  type UseScannedTextHandlerParams,
} from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import type { LightningInvoicePayment } from "@linky-fit/linky-core/state/wallet/walletCommands";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { bech32 } from "@scure/base";
import { encode } from "cbor-x";
import { Effect } from "effect";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { appConfig } from "../platform/config";

const useScannedTextHandler = <T extends ContactRowLike>(
  params: Omit<UseScannedTextHandlerParams<T>, "lnurlProxyOrigin">,
) =>
  useCoreScannedTextHandler({
    ...params,
    lnurlProxyOrigin: appConfig.lnurlProxyOrigin,
  });

const K1 = "b".repeat(64);
const LOGIN_URL = `https://example.com/lnurl-auth?tag=login&k1=${K1}&action=login`;
const encodeLnurl = (url: string) =>
  bech32
    .encode("lnurl", bech32.toWords(new TextEncoder().encode(url)), 2000)
    .toUpperCase();
const lightningInvoice = (amount: number | null) =>
  bech32.encode(
    amount === null ? "lnbc" : `lnbc${amount * 10}n`,
    new Array<number>(111).fill(0),
    5000,
  );
const cashuRequest = (amount: number) =>
  `creqA${encodeBase64Url(encode({ a: amount, u: "sat", t: [{ t: "post", a: "https://pay.example/request" }] }))}`;

const unmounts: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const u of unmounts.splice(0)) await u();
  vi.restoreAllMocks();
});

const setup = async (autoPayLimit = 0) => {
  const fns = {
    requestLnurlAuthConfirmation: vi.fn<(p: LnurlAuthPreview) => void>(),
    requestLnurlWithdrawConfirmation: vi.fn(),
    requestSiteLoginConfirmation: vi
      .fn<(l: SiteLoginRequest) => Promise<void>>()
      .mockResolvedValue(undefined),
    requestLinkauthLogin: vi
      .fn<(l: string) => Promise<void>>()
      .mockResolvedValue(undefined),
    payCashuPaymentRequest: vi
      .fn<(r: CashuPaymentRequestMessageInfo) => Promise<void>>()
      .mockResolvedValue(undefined),
    canPayCashuRequest: vi
      .fn<(r: CashuPaymentRequestMessageInfo) => boolean>()
      .mockReturnValue(true),
    payLightningInvoiceWithCashu: vi
      .fn<(i: string) => Promise<LightningInvoicePayment>>()
      .mockResolvedValue("paid"),
    requestLightningInvoiceConfirmation: vi.fn(),
    saveCashuFromText: vi
      .fn<Parameters<typeof useScannedTextHandler>[0]["saveCashuFromText"]>()
      .mockResolvedValue(undefined),
    setStatus:
      vi.fn<Parameters<typeof useScannedTextHandler>[0]["setStatus"]>(),
    navigate: vi.fn<Parameters<typeof useScannedTextHandler>[0]["navigate"]>(),
  };
  let ref: ReturnType<typeof useScannedTextHandler> | null = null;
  function Probe() {
    const handle = useScannedTextHandler({
      ...fns,
      closeScan: () => undefined,
      contacts: [],
      contactsRepository: { insert: vi.fn(() => Effect.void) },
      currentNpub: null,
      extractCashuTokenFromText: (text) =>
        text.startsWith("cashu") ? text : null,
      lightningInvoiceAutoPayLimit: autoPayLimit,
      onchainSendEnabled: true,
      onContactIdentifierScanned: null,
      openSavedContact: () => {},
      scanAcceptsBankPayment: false,
      scanEntryPoint: null,
      t: (k) => k,
    });
    useEffect(() => {
      ref = handle;
    });
    return null;
  }
  const rendered = await renderIntoDocument(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Probe />
    </RegistryContext.Provider>,
  );
  unmounts.push(rendered.unmount);
  return {
    ...fns,
    handle: async (
      text: string,
      ep?: Parameters<ReturnType<typeof useScannedTextHandler>>[1],
    ) => {
      if (!ref) throw new Error("scan handler did not mount");
      await act(async () => ref!(text, ep));
    },
  };
};

describe("useScannedTextHandler", () => {
  it("confirms LNURL-auth without probing withdraw", async () => {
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
  });

  it.each([
    ["Cashu payment request", cashuRequest(50)],
    ["Lightning invoice", lightningInvoice(50)],
  ])("rejects %s under receive entry-point override", async (_, payload) => {
    const scan = await setup(1000);
    await scan.handle(payload, "receive");
    expect(scan.setStatus).toHaveBeenCalledWith(
      "scanReceiveUnsupportedPayment",
    );
    expect(scan.payCashuPaymentRequest).not.toHaveBeenCalled();
    expect(scan.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
  });

  it.each([1000, 1001, null])(
    "applies auto-pay policy for %s sats",
    async (amount) => {
      const scan = await setup(1000);
      const invoice = lightningInvoice(amount);
      await scan.handle(invoice);
      if (amount === null) {
        expect(scan.payLightningInvoiceWithCashu).not.toHaveBeenCalled();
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

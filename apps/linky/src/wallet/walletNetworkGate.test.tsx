import { MintBalance, MintUrl, NonNegativeAmount } from "@linky-fit/linkshu";
import { useOwnedLightningAddresses } from "@linky-fit/linky-core/react/profile/useOwnedLightningAddresses";
import { usePaymentMintWarmup } from "@linky-fit/linky-core/react/wallet/usePaymentMintWarmup";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { useNetworkReady } from "../shell/useNetworkReady";

const setPageVisible = (visible: boolean) =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: visible ? "visible" : "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });

const offlineRegistry = () => {
  const device = { online: false };
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      lifecycle: { ...ports.lifecycle, isOnline: () => device.online },
    },
  });
  return { device, registry };
};

// Any valid key: the lookup signs its request with it.
const NSEC = "nsec13lzw09lv9pd6zqtfxykleu8ny8hh0ux37r7qedcghz82m7mmwqjsaj430k";

const BALANCES = [
  new MintBalance({
    mint: MintUrl.make("https://mint.example"),
    amount: NonNegativeAmount.make(10),
  }),
];

/** The warmup on the Pay screen as `WalletSync` wires it. */
function PayWarmup({
  warm,
}: {
  readonly warm: (mint: string) => Promise<void>;
}) {
  const { ready } = useNetworkReady();
  usePaymentMintWarmup({
    mintBalances: BALANCES,
    routeKind: "manualPay",
    warmCashuMint: ready ? warm : null,
  });
  return null;
}

/** The owned-address lookup as `WalletSync` wires it through `useNpubCash`. */
function OwnedAddresses({
  setAddresses,
}: {
  readonly setAddresses: (addresses: string[]) => void;
}) {
  const { ready } = useNetworkReady();
  useOwnedLightningAddresses({
    currentNpub: "npub1test",
    currentNsec: NSEC,
    enabled: ready,
    serverUrl: "https://npub.example",
    setOwnedProfileLightningAddresses: setAddresses,
    setOwnedProfileLightningAddressesLoading: () => {},
  });
  return null;
}

describe("the wallet's network work behind useNetworkReady", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("warms the funded mints once the app is ready, and again each time it comes back on Pay", async () => {
    const { device, registry } = offlineRegistry();
    const warm = vi.fn(async () => {});
    await render(<PayWarmup warm={warm} />, registry);
    await settle();
    expect(warm).not.toHaveBeenCalled();

    device.online = true;
    await setPageVisible(true);
    await settle();
    expect(warm).toHaveBeenCalledTimes(1);

    await setPageVisible(false);
    await setPageVisible(true);
    await settle();
    expect(warm).toHaveBeenCalledTimes(2);
  });

  it("asks npub.cash for the owned addresses only once the app is ready", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ data: { user: { name: "bob" } } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { device, registry } = offlineRegistry();
    const setAddresses = vi.fn();
    await render(<OwnedAddresses setAddresses={setAddresses} />, registry);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    device.online = true;
    await setPageVisible(true);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setAddresses).toHaveBeenLastCalledWith(["bob@linky.fit"]);
  });
});

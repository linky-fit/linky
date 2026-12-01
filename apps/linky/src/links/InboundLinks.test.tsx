import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { provideScanCommands } from "../../test/scanCommands";

const openScanned = vi.hoisted(() => vi.fn());
vi.mock("../wallet/walletNavigation", () => ({
  useWalletNavigation: () => ({ openScanned }),
}));
// The shared profile's handling is the Vite app's, tested there; it needs a session's store.
vi.mock("@linky-fit/linky-core/react/contacts/useSharedProfileLink", () => ({
  useSharedProfileLink: () => {},
}));
const wallet = vi.hoisted(() => ({ ready: true, hydrated: true }));
vi.mock("../wallet/useLinkshuCommands", () => ({
  useLinkshuCommands: () => (wallet.ready ? {} : null),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useAccountHydrated: () => wallet.hydrated,
  useContactsRepository: () => null,
}));
vi.mock("@linky-fit/linky-core/react/contacts/useSaveNpubContact", () => ({
  useSaveNpubContact: () => null,
}));

import { InboundLinks } from "./InboundLinks";
import { inboundLinks } from "./pendingLinks";

const TOKEN_TEXT = "cashu:cashuBexample";
const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";

afterEach(() => {
  wallet.ready = true;
  wallet.hydrated = true;
  inboundLinks.drop();
  openScanned.mockClear();
});

describe("InboundLinks", () => {
  it("opens a link that waited for the session once, as typed text", async () => {
    const release = vi.fn();
    inboundLinks.offer({
      link: { _tag: "Text", text: TOKEN_TEXT },
      source: "url",
      release,
    });
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText.mock.calls).toEqual([[TOKEN_TEXT]]);
    expect(release).toHaveBeenCalledOnce();
  });

  it("waits for the wallet runtime before opening a link", async () => {
    wallet.ready = false;
    inboundLinks.offer({
      link: { _tag: "Text", text: TOKEN_TEXT },
      source: "fragment",
    });
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)?.link).toEqual({
      _tag: "Text",
      text: TOKEN_TEXT,
    });
  });

  it("waits for the account's data before opening a link", async () => {
    wallet.hydrated = false;
    const link = { _tag: "Text", text: `nostr:${NPUB}` } as const;
    inboundLinks.offer({ link, source: "url" });
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText).not.toHaveBeenCalled();
    expect(openScanned).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)?.link).toEqual(link);
  });

  it("opens a payment screen with a link's details while running", async () => {
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);
    const destination = {
      route: "lnAddressPay",
      lnAddress: "alice@linky.fit",
    } as const;
    await act(async () =>
      inboundLinks.offer({
        link: { _tag: "Destination", destination },
        source: "fragment",
      }),
    );

    expect(openScanned).toHaveBeenCalledExactlyOnceWith(destination);
    expect(scan.handleScannedText).not.toHaveBeenCalled();
  });
});

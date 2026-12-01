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
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useAccountHydrated: () => true,
  useContactsRepository: () => null,
}));
vi.mock("@linky-fit/linky-core/react/contacts/useSaveNpubContact", () => ({
  useSaveNpubContact: () => null,
}));

import { InboundLinks } from "./InboundLinks";
import { inboundLinks } from "./pendingLinks";

const TOKEN_TEXT = "cashu:cashuBexample";

afterEach(() => {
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

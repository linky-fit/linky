import { derivePubkey, encodeNpub, NostrSecretKey } from "@linky-fit/linkstr";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { ContactSearchCandidateRow } from "./ContactSearchCandidateRow";

const candidate = (
  fields: Partial<ContactSearchCandidate>,
): ContactSearchCandidate => ({
  isExactMatch: true,
  lnAddress: "",
  name: "Alice",
  nip05: "",
  nip05Verified: false,
  npub: "npub1alice",
  pictureUrl: null,
  query: "alice",
  usesLinky: false,
  ...fields,
});

const marksOf = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="img"][aria-label]')]
    .map((mark) => mark.getAttribute("aria-label"))
    .filter((label) => label !== "Alice");

const renderRow = (
  found: ContactSearchCandidate,
  registry = makeTestAppRegistry(),
) =>
  render(
    <ContactSearchCandidateRow
      candidate={found}
      isSavingContact={false}
      onAdd={vi.fn()}
      onOpen={vi.fn()}
    />,
    registry,
  );

describe("ContactSearchCandidateRow", () => {
  it("verifies a NIP-05 name through the platform's proxy origin when its host refuses the direct request", async () => {
    const pubkey = derivePubkey(NostrSecretKey.make(createSecretKey(7)));
    const direct = "https://primal.net/.well-known/nostr.json?name=alice";
    const proxied = `https://app.linky.fit/api/lnurlp?url=${encodeURIComponent(direct)}`;
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) === proxied)
        return new Response(JSON.stringify({ names: { alice: pubkey } }));
      if (String(url) === direct) throw new TypeError("CORS");
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const ports = testPlatformPorts();
    const registry = makeTestAppRegistry({
      ports: {
        ...ports,
        config: { ...ports.config, lnurlProxyOrigin: "https://app.linky.fit" },
      },
    });
    try {
      const container = await renderRow(
        candidate({ nip05: "alice@primal.net", npub: encodeNpub(pubkey) }),
        registry,
      );
      await settle();
      expect(marksOf(container)).toContain("Verified NIP-05 name");
      expect(fetchMock).toHaveBeenCalledWith(proxied, expect.anything());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

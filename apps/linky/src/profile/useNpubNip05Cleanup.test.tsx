import { ProfileMetadata } from "@linky-fit/linkstr";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { useNpubNip05Cleanup } from "@linky-fit/linky-core/react/profile/useNpubNip05Cleanup";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { Exit } from "effect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";

const mocks = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  publishProfile: vi.fn(),
  reportAppLog: vi.fn(),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    fetchProfile: mocks.fetchProfile,
    publishProfile: mocks.publishProfile,
  }),
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: mocks.reportAppLog,
}));

const relayProfile = (metadata: ProfileMetadata) =>
  Exit.succeed({ profile: { metadata, updatedAt: 100 }, status: null });

function Probe({ enabled }: { readonly enabled: boolean }) {
  useNpubNip05Cleanup({ currentNpub: NPUB, enabled });
  return null;
}

/** One mount of the hook, redrawn with `enabled` as a session would change it. */
const session = () => {
  const { items, ports } = memoryKvPorts();
  const registry = makeTestAppRegistry({ ports });
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const draw = (enabled: boolean) =>
    act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Probe enabled={enabled} />
        </RegistryContext.Provider>,
      ),
    );
  return { items, registry, draw, end: () => act(async () => root.unmount()) };
};

describe("useNpubNip05Cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.publishProfile.mockResolvedValue(
      Exit.succeed({ eventId: "event-1" }),
    );
  });

  it("republishes the relay profile without its npub nip05, once per session", async () => {
    mocks.fetchProfile.mockResolvedValue(
      relayProfile(
        new ProfileMetadata({
          name: "Alice",
          lud16: `${NPUB}@linky.fit`,
          nip05: `${NPUB}@linky.fit`,
        }),
      ),
    );
    const cleaned = new ProfileMetadata({
      name: "Alice",
      lud16: `${NPUB}@linky.fit`,
    });
    const { items, registry, draw, end } = session();
    await draw(false);
    expect(mocks.fetchProfile).not.toHaveBeenCalled();

    await draw(true);
    await draw(false);
    await draw(true);
    expect(mocks.fetchProfile).toHaveBeenCalledTimes(1);
    expect(mocks.publishProfile).toHaveBeenCalledExactlyOnceWith(cleaned);
    expect(items.get(`linky_nostr_profile_v2:${NPUB}`)).not.toContain("nip05");
    expect(registry.get(myProfileMetadataAtom)).toEqual(cleaned);
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "profile.npubNip05Dropped",
        links: { wrap: ["event-1"] },
        payload: { droppedNip05: `${NPUB}@linky.fit` },
      }),
    );
    await end();
  });

  it.each([
    ["a bought linky.fit name", "hynek@linky.fit"],
    ["a handle on another domain", "alice@example.com"],
  ])("leaves %s alone", async (_, nip05) => {
    mocks.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ lud16: nip05, nip05 })),
    );
    const { draw, end } = session();
    await draw(true);
    await end();
    expect(mocks.fetchProfile).toHaveBeenCalledTimes(1);
    expect(mocks.publishProfile).not.toHaveBeenCalled();
  });

  it("publishes nothing for a profile without a nip05", async () => {
    mocks.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ name: "Alice" })),
    );
    const { draw, end } = session();
    await draw(true);
    await end();
    expect(mocks.publishProfile).not.toHaveBeenCalled();
  });

  it("publishes nothing when the relay fetch fails", async () => {
    mocks.fetchProfile.mockResolvedValue(Exit.fail("unreachable"));
    const { draw, end } = session();
    await draw(true);
    await end();
    expect(mocks.publishProfile).not.toHaveBeenCalled();
  });

  it("keeps local state when the publish fails", async () => {
    mocks.fetchProfile.mockResolvedValue(
      relayProfile(new ProfileMetadata({ nip05: `${NPUB}@linky.fit` })),
    );
    mocks.publishProfile.mockResolvedValue(Exit.fail("rejected"));
    const { registry, draw, end } = session();
    await draw(true);
    await end();
    expect(mocks.publishProfile).toHaveBeenCalledTimes(1);
    expect(registry.get(myProfileMetadataAtom)).toBeNull();
    expect(mocks.reportAppLog).not.toHaveBeenCalled();
  });
});

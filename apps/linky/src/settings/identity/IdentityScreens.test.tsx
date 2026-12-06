import {
  decodeNsec,
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  type LinkstrConfig,
} from "@linky-fit/linkstr-react";
import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import {
  makeTestAppRegistry,
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import {
  CONTACTS_ONBOARDING_HAS_BACKUPED_KEYS_STORAGE_KEY,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import {
  createSlip39Seed,
  deriveNostrKeysFromSlip39,
} from "@linky-fit/linky-core/utils/slip39Nostr";
import { Effect, Exit } from "effect";
import * as Clipboard from "expo-clipboard";
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { byTestId, press } from "../../../test/dom";
import type { publishCandidateProfile } from "./publishCandidateProfile";
import { render, settle } from "../../../test/render";

const CUSTOM_KEY = NostrSecretKey.make(createSecretKey(7));
const CUSTOM = encodeNsec(CUSTOM_KEY);
const CUSTOM_NPUB = encodeNpub(derivePubkey(CUSTOM_KEY));
const waitingLink = () =>
  inboundLinks.offer({
    link: { _tag: "Text", text: "cashu:cashuBwaiting" },
    source: "url",
  });

const fake: {
  items: Map<string, string>;
  refuseNsec: boolean;
  /** The next nsec write lands but reports a failure; every later one is refused. */
  nsecLandsOnceRefused: boolean;
  publishProfile: Mock<typeof publishCandidateProfile>;
  setIdentity: Mock<(row: unknown) => Effect.Effect<void>>;
  appendNotices: Mock<(input: unknown) => Promise<void>>;
  forgetSystemLinks: Mock<() => void>;
  /** The nsec stored each time the beacon was stopped. */
  beaconStoppedOver: Array<string | undefined>;
  /** Whether native confirms the beacon stopped. */
  beaconStops: boolean;
  beaconBack: Mock<() => void>;
} = vi.hoisted(() => ({
  items: new Map(),
  refuseNsec: false,
  nsecLandsOnceRefused: false,
  publishProfile: vi.fn(),
  setIdentity: vi.fn(),
  appendNotices: vi.fn(async () => {}),
  forgetSystemLinks: vi.fn(),
  beaconStoppedOver: [],
  beaconStops: true,
  beaconBack: vi.fn(),
}));

vi.mock("../../beacon/identityChange", () => ({
  stopBeaconBeforeIdentityChange: async () => {
    fake.beaconStoppedOver.push(fake.items.get(NOSTR_NSEC_STORAGE_KEY));
    return fake.beaconStops;
  },
  identityChangeAbandoned: fake.beaconBack,
}));

vi.mock("../../links/systemLinks", () => ({
  forgetSystemLinks: fake.forgetSystemLinks,
}));

vi.mock("../../platform/secretStore", () => {
  const store: SecretStore = {
    read: async (key) => fake.items.get(key) ?? null,
    writeSet: async (entries) => {
      for (const [key, value] of Object.entries(entries)) {
        if (key === NOSTR_NSEC_STORAGE_KEY && fake.nsecLandsOnceRefused) {
          fake.items.set(key, value);
          fake.nsecLandsOnceRefused = false;
          fake.refuseNsec = true;
          throw new SecretsNotSaved([key]);
        }
        if (key === NOSTR_NSEC_STORAGE_KEY && fake.refuseNsec)
          throw new SecretsNotSaved([key]);
        fake.items.set(key, value);
      }
    },
    remove: async (key) => void fake.items.delete(key),
  };
  return { deviceSecretStore: store };
});
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    fetchProfile: async () => Exit.fail("offline"),
  }),
}));
vi.mock("./publishCandidateProfile", () => ({
  publishCandidateProfile: fake.publishProfile,
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useInboxCursorsRepository: () => null,
  useIdentityRepository: () => ({ set: fake.setIdentity }),
}));
vi.mock("@linky-fit/linky-core/react/messages/useMessagesCommands", () => ({
  useMessagesCommands: () => ({
    appendIdentityChangeNotices: fake.appendNotices,
  }),
}));
vi.mock("@linky-fit/linky-core/utils/npubCashOwnedAddress", () => ({
  fetchOwnedLightningAddress: async () => null,
}));
vi.mock("@linky-fit/linky-core/react/profile/useEffectiveProfile", () => ({
  useEffectiveProfile: () => ({
    effectiveMyLightningAddress: "me@linky.fit",
    effectiveProfileName: "Me Myself",
    effectiveProfilePicture: null,
  }),
}));

import { FORGET_CACHED_LINK_STORAGE_KEY } from "../../links/forgetInboundLinks";
import { inboundLinks } from "../../links/pendingLinks";
import { MasterKeysScreen } from "./MasterKeysScreen";
import { NostrIdentityScreen } from "./NostrIdentityScreen";

let seed = "";
let derived = "";

beforeAll(async () => {
  seed = (await createSlip39Seed()) ?? "";
  derived = (await deriveNostrKeysFromSlip39(seed))?.nsec ?? "";
});

afterEach(() => {
  fake.items.clear();
  fake.beaconStoppedOver.length = 0;
  fake.beaconStops = true;
  fake.beaconBack.mockClear();
  fake.refuseNsec = false;
  fake.nsecLandsOnceRefused = false;
  fake.publishProfile.mockReset();
  fake.setIdentity.mockReset();
  fake.appendNotices.mockClear();
  fake.forgetSystemLinks.mockClear();
  inboundLinks.reset();
  vi.mocked(Clipboard.setStringAsync).mockClear();
  vi.mocked(Clipboard.getStringAsync).mockReset();
});

const mount = async (
  identity: "derived" | "custom",
  { refusesLinkRecord = false }: { readonly refusesLinkRecord?: boolean } = {},
) => {
  const nsec = identity === "derived" ? derived : CUSTOM;
  fake.items.set(NOSTR_NSEC_STORAGE_KEY, nsec);
  if (identity === "custom")
    fake.items.set(NOSTR_ATTACHED_NSEC_STORAGE_KEY, CUSTOM);
  const memory = memoryKv({
    [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: identity,
  });
  const items = memory.items;
  const kv = {
    ...memory.kv,
    trySetItem: (key: string, value: string) =>
      !(refusesLinkRecord && key === FORGET_CACHED_LINK_STORAGE_KEY) &&
      memory.kv.trySetItem(key, value),
  };
  const reload = vi.fn();
  const base = testPlatformPorts({ kv });
  const registry = makeTestAppRegistry({
    ports: { ...base, lifecycle: { ...base.lifecycle, reload } },
    session: signedInSession({ nsec, slip39Seed: seed }),
  });
  fake.publishProfile.mockResolvedValue(true);
  fake.setIdentity.mockReturnValue(Effect.void);
  // The app's runtime, as the shell configured it for the current identity.
  const runtimeConfig: LinkstrConfig = {
    secretKey: NostrSecretKey.make(createSecretKey(9)),
    readRelays: [],
    writeRelays: [],
  };
  registry.set(linkstrConfigAtom, runtimeConfig);
  // The shell keeps the config subscribed; unsubscribed, the registry drops it.
  registry.mount(linkstrConfigAtom);
  const container = await render(<NostrIdentityScreen />, registry);
  await settle();
  return { container, kvItems: items, reload, registry, runtimeConfig };
};

describe("NostrIdentityScreen", () => {
  it("marks the derived identity in use and copies its nsec only on the second press", async () => {
    const { container } = await mount("derived");
    expect(
      byTestId(container, "nostr-identity-current")?.textContent,
    ).toContain("Me Myself");
    await press(byTestId(container, "copy-nostr-keys"));
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
    await press(byTestId(container, "copy-nostr-keys"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(derived);
  });

  it("switches to a pasted custom identity: publishes its profile, stores it, mirrors it, forgets waiting links and restarts", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    const { container, kvItems, reload } = await mount("derived");
    waitingLink();
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    // Relays did not answer, so the user picks the profile the identity publishes.
    expect(fake.publishProfile).not.toHaveBeenCalled();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.publishProfile).toHaveBeenCalledOnce();
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(CUSTOM);
    expect(fake.items.get(NOSTR_ATTACHED_NSEC_STORAGE_KEY)).toBe(CUSTOM);
    expect(kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)).toBe("custom");
    expect(fake.setIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ nsec: CUSTOM, source: "custom" }),
    );
    expect(fake.appendNotices).toHaveBeenCalledWith(
      expect.objectContaining({ identitySource: "custom" }),
    );
    expect(inboundLinks.take(() => true)).toBeNull();
    expect(fake.forgetSystemLinks).toHaveBeenCalledOnce();
    expect(kvItems.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(CUSTOM_NPUB);
    expect(reload).toHaveBeenCalledOnce();
    // The beacon stopped while the device still ran the old identity.
    expect(fake.beaconStoppedOver).toEqual([derived]);
  });

  it("stays on the old identity, its runtime and queued sends untouched, and restarts nothing when the device does not keep the new one", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    fake.refuseNsec = true;
    const { container, kvItems, reload, registry, runtimeConfig } =
      await mount("derived");
    waitingLink();
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.publishProfile).toHaveBeenCalledOnce();
    expect(fake.publishProfile.mock.calls[0]?.[0]).toEqual(decodeNsec(CUSTOM));
    // The outbox lives in the app's runtime, which never saw the candidate key.
    expect(registry.get(linkstrConfigAtom)).toBe(runtimeConfig);
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(derived);
    expect(fake.items.has(NOSTR_ATTACHED_NSEC_STORAGE_KEY)).toBe(false);
    expect(kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)).toBe("derived");
    expect(fake.setIdentity).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)).not.toBeNull();
    expect(kvItems.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(fake.beaconBack).toHaveBeenCalled();
  });

  it("stays on the old identity and restarts nothing while the beacon does not confirm it stopped", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    fake.beaconStops = false;
    const { container, reload } = await mount("derived");
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.beaconStoppedOver).toEqual([derived]);
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(derived);
    expect(fake.setIdentity).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps the record of the cached link when a refused nsec write landed and its undo was refused, as the next start runs on the new identity", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    fake.nsecLandsOnceRefused = true;
    const { container, kvItems, reload } = await mount("derived");
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(CUSTOM);
    expect(kvItems.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(CUSTOM_NPUB);
    expect(reload).not.toHaveBeenCalled();
  });

  it("stays on the old identity and leaves no record of the cached link when no relay takes the profile, which the next start would read as asking to discard its link", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    const { container, kvItems, reload } = await mount("derived");
    fake.publishProfile.mockResolvedValue(false);
    waitingLink();
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.publishProfile).toHaveBeenCalledOnce();
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(derived);
    expect(kvItems.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
    expect(inboundLinks.take(() => true)).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
    // The beacon was never stopped, so it keeps running as the user left it.
    expect(fake.beaconStoppedOver).toEqual([]);
    expect(fake.beaconBack).not.toHaveBeenCalled();
  });

  it("stays on the old identity and keeps its links when the device storage refuses the record that has the next start discard the system's link", async () => {
    vi.mocked(Clipboard.getStringAsync).mockResolvedValue(CUSTOM);
    const { container, kvItems, reload } = await mount("derived", {
      refusesLinkRecord: true,
    });
    waitingLink();
    await press(byTestId(container, "paste-nostr-keys"));
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.publishProfile).not.toHaveBeenCalled();
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(derived);
    expect(kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)).toBe("derived");
    expect(inboundLinks.take(() => true)).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("with a custom identity switches back to the derived one on the second press, keeping the custom one attached", async () => {
    const { container, kvItems, reload } = await mount("custom");
    const toDerived = () => byTestId(container, "switch-to-derived-identity");
    await press(toDerived());
    expect(fake.publishProfile).not.toHaveBeenCalled();
    await press(toDerived());
    await settle();
    await press(byTestId(document.body, "identity-profile-confirm"));
    await settle();
    expect(fake.items.get(NOSTR_NSEC_STORAGE_KEY)).toBe(derived);
    expect(fake.items.get(NOSTR_ATTACHED_NSEC_STORAGE_KEY)).toBe(CUSTOM);
    expect(kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)).toBe("derived");
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("MasterKeysScreen", () => {
  it("masks the recovery seed until the user shows it and copies it only when asked", async () => {
    const { kv, items } = memoryKv();
    const registry = makeTestAppRegistry({
      ports: testPlatformPorts({ kv }),
      session: signedInSession({ slip39Seed: seed }),
    });
    const container = await render(<MasterKeysScreen />, registry);
    const words = () => byTestId(container, "seed-words")?.textContent ?? "";
    const first = seed.split(" ")[0] ?? "";
    expect(words()).not.toContain(first);
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
    await press(byTestId(container, "seed-toggle"));
    expect(words()).toContain(first);
    await press(byTestId(container, "seed-copy"));
    await settle();
    expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(seed);
    expect(items.get(CONTACTS_ONBOARDING_HAS_BACKUPED_KEYS_STORAGE_KEY)).toBe(
      "1",
    );
  });
});

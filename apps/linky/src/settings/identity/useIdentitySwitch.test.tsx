import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { expect, it, vi } from "vitest";
import { buttonNamed, press } from "../../../test/dom";
import { render } from "../../../test/render";
import { useIdentitySwitch } from "./useIdentitySwitch";

const nsecOf = (seed: number) =>
  encodeNsec(NostrSecretKey.make(createSecretKey(seed)));

const { switchStoredIdentity, stopBeacon } = vi.hoisted(() => ({
  switchStoredIdentity: vi.fn(),
  stopBeacon: vi.fn(),
}));
vi.mock("./storedIdentitySwitch", () => ({ switchStoredIdentity }));
vi.mock("./publishCandidateProfile", () => ({
  publishCandidateProfile: async () => true,
}));
vi.mock("../../beacon/identityChange", () => ({
  identityChangeAbandoned: () => {},
  stopBeaconBeforeIdentityChange: stopBeacon,
}));
vi.mock("../../contacts/clipboard", () => ({
  readClipboardText: async () => nsecOf(12),
}));
vi.mock("@linky-fit/linky-core/lib/keySwitchProfile", async (original) => ({
  ...(await original<
    typeof import("@linky-fit/linky-core/lib/keySwitchProfile")
  >()),
  checkIdentityForSwitch: async () => ({
    check: { kind: "none" },
    lightningAddress: "anna@npub.linky.fit",
  }),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useIdentityRepository: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/messages/useMessagesCommands", () => ({
  useMessagesCommands: () => null,
}));

const Paste = () => {
  const { pasteCustomIdentity } = useIdentitySwitch();
  return <button onClick={() => void pasteCustomIdentity()}>paste</button>;
};

it.each([
  ["the beacon does not stop", false, "beaconNotStopped"],
  ["the device does not save it", true, "nostrIdentitySwitchFailed"],
] as const)("says why the identity stays when %s", async (_, stops, key) => {
  stopBeacon.mockResolvedValue(stops);
  switchStoredIdentity.mockRejectedValue(new Error("not saved"));
  const reload = vi.fn();
  const { ports } = memoryKvPorts({ "linky.lang": "de" });
  const registry = makeTestAppRegistry({
    ports: { ...ports, lifecycle: { ...ports.lifecycle, reload } },
    session: signedInSession({ nsec: nsecOf(11), slip39Seed: "seed" }),
  });
  const screen = await render(<Paste />, registry);

  await press(buttonNamed(screen, "paste"));

  await vi.waitFor(() =>
    expect(registry.get(toastsAtom).map((toast) => toast.message)).toEqual([
      translations.de[key],
    ]),
  );
  expect(switchStoredIdentity).toHaveBeenCalledTimes(stops ? 1 : 0);
  expect(reload).not.toHaveBeenCalled();
});

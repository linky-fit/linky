import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  makeTestAppRegistry,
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

it("never switches the identity while the beacon has not stopped", async () => {
  stopBeacon.mockResolvedValue(false);
  const registry = makeTestAppRegistry({
    session: signedInSession({ nsec: nsecOf(11), slip39Seed: "seed" }),
  });
  const screen = await render(<Paste />, registry);

  await press(buttonNamed(screen, "paste"));

  await vi.waitFor(() => expect(registry.get(toastsAtom)).toHaveLength(1));
  expect(stopBeacon).toHaveBeenCalledOnce();
  expect(switchStoredIdentity).not.toHaveBeenCalled();
});

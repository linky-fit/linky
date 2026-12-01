import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";

const fake = vi.hoisted(() => ({ adopt: vi.fn(async () => {}) }));

vi.mock("@linky-fit/linky-core/react/useSyncedNostrIdentity", () => ({
  useSyncedNostrIdentityToAdopt: () => ({
    nsec: "nsec1older",
    npub: null,
    source: "derived",
    switchedAtSec: null,
  }),
}));
vi.mock("./adoptSyncedIdentity", () => ({ adoptSyncedIdentity: fake.adopt }));

import { SyncedIdentityAdoption } from "./SyncedIdentityAdoption";

afterEach(() => fake.adopt.mockClear());

describe("SyncedIdentityAdoption", () => {
  it("adopts the identity another device made active", async () => {
    await render(<SyncedIdentityAdoption />);
    expect(fake.adopt).toHaveBeenCalledOnce();
  });

  it("adopts nothing in a start that finished this device's own switch, whose row may still be the older one", async () => {
    const registry = makeTestAppRegistry();
    registry.set(finishedIdentitySwitchAtom, true);
    await render(<SyncedIdentityAdoption />, registry);
    expect(fake.adopt).not.toHaveBeenCalled();
  });
});

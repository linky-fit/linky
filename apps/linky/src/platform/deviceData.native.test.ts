import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { wipeDeviceData } from "./deviceData.native";

type Deletion =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: { readonly type: string } };

const fake = vi.hoisted((): { calls: Array<string>; deletion: Deletion } => ({
  calls: [],
  deletion: { ok: true },
}));

vi.mock("./deviceStorage.native", () => ({
  clearDeviceStorage: () => fake.calls.push("clearDeviceStorage"),
}));

vi.mock("@linky-fit/linky-core/state/session/evolu", async () => {
  const { Atom } = await import("effect/reactivity");
  const deleteDatabase = () => {
    fake.calls.push("deleteDatabase");
    return Promise.resolve(fake.deletion);
  };
  return { evoluAtom: Atom.make({ evolu: { deleteDatabase } }) };
});

const registry = () => {
  const ports = testPlatformPorts();
  const clearIdentity = () =>
    Promise.resolve(void fake.calls.push("clearIdentity"));
  return makeTestAppRegistry({
    ports: { ...ports, secrets: { ...ports.secrets, clearIdentity } },
  });
};

describe("wipeDeviceData on a phone", () => {
  it("clears the device storage and the identity before the deletion that restarts the app, and rejects when it fails", async () => {
    await wipeDeviceData(registry());
    expect(fake.calls).toEqual([
      "clearDeviceStorage",
      "clearIdentity",
      "deleteDatabase",
    ]);

    fake.deletion = { ok: false, error: { type: "EvoluDisposedError" } };
    await expect(wipeDeviceData(registry())).rejects.toThrow(
      "EvoluDisposedError",
    );
  });
});

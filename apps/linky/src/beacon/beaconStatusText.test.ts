import { en } from "@linky-fit/linky-core/i18n/en";
import type { UseBeacon } from "@linky-fit/linky-core/react/beacon/useBeacon";
import { describe, expect, it } from "vitest";
import { beaconStatusText } from "./beaconStatusText";

const t = (key: keyof typeof en) => en[key];
const running = {
  running: true,
  bluetoothOn: true,
  advertising: true,
  error: null,
};
const beacon = (patch: Partial<UseBeacon>): UseBeacon => ({
  enabled: true,
  setEnabled: () => Promise.resolve(),
  trade: "none",
  setTrade: () => {},
  permission: "granted",
  requestPermissions: () => {},
  status: running,
  introSeen: true,
  markIntroSeen: () => {},
  keyCount: 2,
  ...patch,
});

describe("beaconStatusText", () => {
  it.each([
    ["switched off", { enabled: false }, "Off"],
    ["permission not asked yet", { permission: "prompt" }, "Permission needed"],
    [
      "permission denied, also for good",
      { permission: "denied" },
      "Permission needed",
    ],
    [
      "Bluetooth off",
      { status: { ...running, bluetoothOn: false } },
      "Bluetooth is off",
    ],
    [
      "no Bluetooth radio to use",
      { status: { ...running, error: "bluetooth_unavailable" } },
      "Bluetooth is off",
    ],
    [
      "the service refused to start",
      { status: { ...running, running: false, error: "start_not_allowed" } },
      "Not broadcasting",
    ],
    [
      "advertising failed",
      { status: { ...running, error: "advertise_failed_1" } },
      "Not broadcasting",
    ],
    ["one contact", { keyCount: 1 }, "Broadcasting to 1 contact"],
    ["several contacts", {}, "Broadcasting to 2 contacts"],
  ] satisfies ReadonlyArray<[string, Partial<UseBeacon>, string]>)(
    "shows the Vite app's notice when %s",
    (_, patch, text) => {
      expect(beaconStatusText(beacon(patch), t)).toBe(text);
    },
  );
});

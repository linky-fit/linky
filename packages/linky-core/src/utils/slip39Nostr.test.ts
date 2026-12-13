import { recoverMasterSecretFromSlip39Share } from "@linky-fit/identity";
import { describe, expect, it, vi } from "vitest";
import * as U from "../utils";
vi.mock("@linky-fit/identity", async (orig) => {
  const a = await orig<typeof import("@linky-fit/identity")>();
  return {
    ...a,
    recoverMasterSecretFromSlip39Share: vi.fn(
      a.recoverMasterSecretFromSlip39Share,
    ),
  };
});
const SHARE =
  "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky";
const OTHER =
  "duckling enlarge academic academic agency result length solution fridge kidney coal piece deal husband erode duke ajar critical decision keyboard";
const deriveAll = (s: string) =>
  Promise.all([
    U.deriveNostrKeysFromSlip39(s),
    U.deriveEvoluOwnerMnemonicFromSlip39(s, "meta", 0),
    U.deriveCashuBip85MnemonicFromSlip39(s),
  ]);
describe("slip39Nostr", () => {
  it("recovers the master secret once for every derivation from one share", async () => {
    const [keys, app, cashu] = await deriveAll(SHARE);
    await deriveAll(SHARE);
    expect([keys?.nsec, app, cashu]).toEqual([
      "nsec13lzw09lv9pd6zqtfxykleu8ny8hh0ux37r7qedcghz82m7mmwqjsaj430k",
      "diet swift world sand heart donate squeeze never inner glove ability exist",
      "welcome trigger where when inflict token ready resist humble lift alert peanut cook place virus field banana smile oven hobby tail chair manage easily",
    ]);
    expect(recoverMasterSecretFromSlip39Share).toHaveBeenCalledTimes(1);
    const [other] = await deriveAll(OTHER);
    expect(other?.nsec).not.toBe(keys?.nsec);
    expect(recoverMasterSecretFromSlip39Share).toHaveBeenCalledTimes(2);
    U.forgetRecoveredMasterSecret();
    await deriveAll(OTHER);
    expect(recoverMasterSecretFromSlip39Share).toHaveBeenCalledTimes(3);
  });
  it("returns null for text that is not a share", async () => {
    expect(await deriveAll("not a share")).toEqual([null, null, null]);
  });
});

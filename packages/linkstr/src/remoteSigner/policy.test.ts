import { expect, it } from "vitest";
import { ALL_SIGNER_PERMISSIONS, isSignerPermissionGranted } from "./policy";

it.each([
  [["sign_event:1"], "sign_event:1", true],
  [["sign_event:1"], "sign_event:11", false],
  [["nip44_encrypt"], "nip44_decrypt", false],
  [[ALL_SIGNER_PERMISSIONS], "sign_event:30078", true],
  [[ALL_SIGNER_PERMISSIONS], "nip44_decrypt", true],
  [[ALL_SIGNER_PERMISSIONS], "sign_event:0", false],
  [[ALL_SIGNER_PERMISSIONS], "sign_event:10050", false],
  [["sign_event:10002"], "sign_event:10002", false],
])("%j covers %s: %s", (granted, permission, covered) => {
  expect(isSignerPermissionGranted(granted, permission)).toBe(covered);
});

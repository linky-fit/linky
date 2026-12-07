import { ProfileMetadata } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { resolveContactProfile } from "./contactProfile";

const NPUB = "npub1gcxzte5zlkncx26j68ez60fzkvtkm9e0vrwdcvsjakxf9mu9qewqlfnj5z";

const metadata = (fields: { lud16?: string; name?: string }): ProfileMetadata =>
  new ProfileMetadata(fields);

describe("resolveContactProfile", () => {
  it("splits overridden fields into local and metadata-backed public", () => {
    const resolved = resolveContactProfile(
      {
        lnAddress: "custom@ln.example",
        lnAddressSetByUser: true,
        name: "Moje jméno",
        nameSetByUser: true,
        npub: NPUB,
      },
      metadata({ lud16: "vitor@vitorpamplona.com", name: "Vitor" }),
    );
    expect(resolved.hasLocalName).toBe(true);
    expect(resolved.hasLocalLnAddress).toBe(true);
    expect(resolved.localName).toBe("Moje jméno");
    expect(resolved.localLnAddress).toBe("custom@ln.example");
    expect(resolved.name).toBe("Vitor");
    expect(resolved.lnAddress).toBe("vitor@vitorpamplona.com");
  });
});

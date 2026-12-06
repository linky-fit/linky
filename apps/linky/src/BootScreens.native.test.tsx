import { describe, expect, it } from "vitest";
import { render } from "../test/render";
import { BootNotice } from "./BootScreens.native";

const NSEC = `nsec1${"q".repeat(58)}`;

describe("a phone's BootNotice", () => {
  it("shows a boot error with its secrets redacted", async () => {
    const container = await render(
      <BootNotice
        status={{
          _tag: "Failed",
          error: new Error(`could not read ${NSEC} from the keychain`),
        }}
      />,
    );
    expect(container.textContent).toContain("could not read");
    expect(container.textContent).toContain("[redacted secret key]");
    expect(container.textContent).not.toContain(NSEC);
  });
});

import { Platform } from "react-native";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "../test/render";
import { Button } from "./controls";
import { FileAttachment } from "./messaging";

const webOS = Platform.OS;
afterEach(() => {
  Object.assign(Platform, { OS: webOS });
});

const labelOf = async (element: React.ReactElement) =>
  (await render(element)).querySelector("button")?.getAttribute("aria-label");

describe("busy controls on Android", () => {
  it.each([
    ["Button", (loading: boolean) => <Button loading={loading}>Pay</Button>],
    [
      "FileAttachment",
      (loading: boolean) => (
        <FileAttachment name="Pay" loading={loading} onPress={() => {}} />
      ),
    ],
  ])("%s names itself by its text, loading or idle", async (_name, element) => {
    Object.assign(Platform, { OS: "android" });
    expect(await labelOf(element(true))).toBe("Pay");
    expect(await labelOf(element(false))).toBe("Pay");
  });

  it("keeps a label the caller passed", async () => {
    Object.assign(Platform, { OS: "android" });
    expect(
      await labelOf(
        <Button loading aria-label="Pay 21 sats">
          Pay
        </Button>,
      ),
    ).toBe("Pay 21 sats");
  });

  it("leaves the web's button unlabelled", async () => {
    expect(await labelOf(<Button loading>Pay</Button>)).toBeNull();
  });
});

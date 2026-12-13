import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { desktopChannel } from "./channel";

it("starts on Production and remembers the selection across launches", ({
  onTestFinished,
}) => {
  const profile = mkdtempSync(path.join(tmpdir(), "linky-desktop-"));
  onTestFinished(() => rmSync(profile, { recursive: true }));
  const launch = (override?: string) => desktopChannel(profile, override);
  const production = launch();
  expect(production.channel).toBe("Production");
  expect(production.appUrl.origin).toBe("https://app.linky.fit");
  production.switchChannel();
  const nightly = launch();
  expect(nightly.channel).toBe("Nightly");
  expect(nightly.appUrl.origin).toBe("https://nightly.app.linky.fit");
  expect(launch("http://localhost:5290/dev").appUrl.href).toBe(
    "http://localhost:5290/dev",
  );
  nightly.switchChannel();
  expect(launch().channel).toBe("Production");
});

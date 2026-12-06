import type { InspectorRow } from "@linky-fit/linky-core/inspector/inspector";
import {
  makeTestAppRegistry,
  memoryKv,
} from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { Platform } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { appInspector } from "./appInspector";

vi.mock("../platform/inspectorLogs", () => ({
  inspectorLogStorage: {
    load: async () => [],
    apply: async () => {},
    clear: async () => {},
  },
}));

import {
  InspectorSettingsScreen,
  InspectorTimelineScreen,
} from "./InspectorScreens";

const row = (
  channel: string,
  tag: string,
  links: Record<string, string> = {},
): InspectorRow => ({
  at: Date.now(),
  channel,
  tag,
  summary: `${tag} happened`,
  links,
  payload: { tag },
});

const { kv, items } = memoryKv();
appInspector.configure({ kv, isDev: false });

afterEach(() => {
  appInspector.setLiveEnabled(false);
  appInspector.setLogsEnabled(false);
});

const tags = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-testid="timeline-row"]')].map(
    (element) => element.textContent ?? "",
  );

describe("InspectorSettingsScreen", () => {
  it("turns the live inspector and the log on, on this device only", async () => {
    const container = await render(
      <InspectorSettingsScreen />,
      makeTestAppRegistry(),
    );
    await press(
      byTestId(container, "inspector-live")?.querySelector('[role="switch"]') ??
        null,
    );
    await press(
      byTestId(container, "inspector-logs")?.querySelector('[role="switch"]') ??
        null,
    );
    expect(appInspector.liveEnabled()).toBe(true);
    expect(appInspector.logsEnabled()).toBe(true);
    expect(items.get("linky.inspector_enabled")).toBe("true");
    expect(items.get("linky.inspector_logs_enabled")).toBe("true");
  });

  it("offers the push debug report on the web only", async () => {
    const web = await render(<InspectorSettingsScreen />);
    expect(byTestId(web, "inspector-push-debug")).not.toBeNull();
    const os = vi.spyOn(Platform, "OS", "get").mockReturnValue("ios");
    try {
      const phone = await render(<InspectorSettingsScreen />);
      expect(byTestId(phone, "inspector-push-debug")).toBeNull();
    } finally {
      os.mockRestore();
    }
  });
});

describe("InspectorTimelineScreen", () => {
  it("shows the rows newest first, filters them and opens one's detail and related rows", async () => {
    appInspector.setLiveEnabled(true);
    const container = await render(<InspectorTimelineScreen />);
    await act(async () => {
      appInspector.sink.report([
        row("nostr.operation", "chat.sendText", { rumor: "r1" }),
      ]);
      appInspector.sink.report([row("cashu", "send.send")]);
      appInspector.sink.report([
        row("nostr.wire", "WirePublished", { rumor: "r1" }),
      ]);
    });
    expect(tags(container)).toEqual([
      expect.stringContaining("WirePublished"),
      expect.stringContaining("send.send"),
      expect.stringContaining("chat.sendText"),
    ]);

    await typeInto(byTestId(container, "timeline-filter"), "sendtext");
    expect(tags(container)).toEqual([expect.stringContaining("chat.sendText")]);
    await typeInto(byTestId(container, "timeline-filter"), "");

    const rows = container.querySelectorAll<HTMLElement>(
      '[data-testid="timeline-row"]',
    );
    await press(rows[0] ?? null);
    expect(byTestId(document.body, "inspector-payload")?.textContent).toContain(
      "WirePublished",
    );
    const related = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "Show related",
    );
    await press(related ?? null);
    expect(tags(container)).toEqual([
      expect.stringContaining("WirePublished"),
      expect.stringContaining("chat.sendText"),
    ]);
  });
});

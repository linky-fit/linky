import { describe, expect, test } from "vitest";
import { placeMessageContextMenu } from "./message-context-menu-placement";

const screen = {
  screenHeight: 800,
  safeTop: 50,
  safeBottom: 30,
  reactionsHeight: 52,
  menuHeight: 200,
};

describe("placeMessageContextMenu", () => {
  test("leaves a message in place when both menus fit around it", () => {
    expect(
      placeMessageContextMenu({
        ...screen,
        anchor: { x: 0, y: 300, width: 300, height: 60 },
      }),
    ).toEqual({ previewTop: 300, previewHeight: 60 });
  });

  test("lifts a message near the bottom so its actions fit below it", () => {
    const { previewTop } = placeMessageContextMenu({
      ...screen,
      anchor: { x: 0, y: 650, width: 300, height: 60 },
    });
    // 800 - 30 safe - 8 edge - 200 menu - 8 gap - 60 message
    expect(previewTop).toBe(494);
  });

  test("drops a message at the top so the reactions fit above it", () => {
    const { previewTop } = placeMessageContextMenu({
      ...screen,
      anchor: { x: 0, y: 40, width: 300, height: 60 },
    });
    // 50 safe + 8 edge + 52 reactions + 8 gap
    expect(previewTop).toBe(118);
  });

  test("clips a message taller than the room between the menus", () => {
    expect(
      placeMessageContextMenu({
        ...screen,
        anchor: { x: 0, y: 100, width: 300, height: 900 },
      }),
    ).toEqual({ previewTop: 118, previewHeight: 436 });
  });
});

import { describe, expect, test } from "vitest";
import {
  layoutMessageContextMenu,
  messageContextMenuTargetAt,
  placeMessageContextMenu,
} from "./styles";

const screen = {
  screenHeight: 800,
  safeTop: 50,
  safeBottom: 30,
  reactionsHeight: 52,
  menuHeight: 200,
};
const anchor = (y: number, height = 60) => ({ x: 0, y, width: 300, height });

describe("placeMessageContextMenu", () => {
  test("leaves a message in place when both menus fit around it", () => {
    expect(placeMessageContextMenu({ ...screen, anchor: anchor(300) })).toEqual(
      {
        previewTop: 300,
        previewHeight: 60,
      },
    );
  });
  test("lifts a message near the bottom so its actions fit below it", () => {
    expect(
      placeMessageContextMenu({ ...screen, anchor: anchor(650) }).previewTop,
    ).toBe(494);
  });
  test("clips a message taller than the room between the menus", () => {
    expect(
      placeMessageContextMenu({ ...screen, anchor: anchor(100, 900) }),
    ).toEqual({
      previewTop: 118,
      previewHeight: 436,
    });
  });
});

const hold = {
  id: 1,
  liftKey: "m",
  row: { x: 0, y: 300, width: 400, height: 60 },
  bubble: { x: 260, y: 300, width: 120, height: 60 },
  origin: { x: 300, y: 330 },
  host: { pageX: 0, pageY: 100, width: 400, height: 700 },
};

describe("layoutMessageContextMenu", () => {
  const layout = layoutMessageContextMenu({
    hold,
    side: "end",
    reactionCount: 3,
    actionCount: 2,
    windowHeight: 800,
    safeTop: 50,
    safeBottom: 30,
  });
  test("aligns both bars to the bubble's edge around the row", () => {
    expect(layout).toEqual({
      previewTop: 300,
      previewHeight: 60,
      reactions: { x: 236, y: 240, width: 144, height: 52 },
      actions: { x: 140, y: 368, width: 240, height: 96 },
    });
  });
  test("finds the emoji and the action under a finger in the host", () => {
    const at = (x: number, y: number) =>
      messageContextMenuTargetAt({
        point: { x, y },
        reactions: layout.reactions,
        reactionCount: 3,
        actions: layout.actions,
        actionCount: 2,
      });
    expect(at(380 - 4 - 22, 266)).toEqual({ kind: "reaction", index: 2 });
    expect(at(150, 368 + 4 + 44 + 10)).toEqual({ kind: "action", index: 1 });
    expect(at(300, 330)).toBeNull();
  });
});

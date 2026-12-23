import { expect, test } from "vitest";
import {
  layoutMessageContextMenu,
  messageContextMenuTargetAt,
} from "./message-context-menu-placement";

// A host below a 100pt header on an 800pt window, holding a 120pt outgoing bubble at the right of its row.
const hold = {
  id: 1,
  liftKey: "m",
  row: { x: 0, y: 300, width: 400, height: 60 },
  bubble: { x: 260, y: 300, width: 120, height: 60 },
  origin: { x: 300, y: 330 },
  host: { pageX: 0, pageY: 100, width: 400, height: 700 },
};

test("finds the emoji and the action under a finger in the host", () => {
  const layout = layoutMessageContextMenu({
    hold,
    side: "end",
    reactionCount: 3,
    actionCount: 2,
    windowHeight: 800,
    safeTop: 50,
    safeBottom: 30,
  });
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

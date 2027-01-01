import { isRememberableSignerPermission } from "@linky-fit/linkstr";
import { expect, it } from "vitest";
import {
  ASKED_ACTIONS,
  MESSAGE_ACTIONS,
  PUBLIC_ACTIONS,
} from "./signerActions";

it("offers a switch only for what a grant can cover", () => {
  const permissionsOf = (actions: typeof ASKED_ACTIONS) =>
    actions.flatMap(({ permissions }) => permissions);
  expect(
    permissionsOf([...PUBLIC_ACTIONS, ...MESSAGE_ACTIONS]).filter(
      (p) => !isRememberableSignerPermission(p),
    ),
  ).toEqual([]);
  expect(
    permissionsOf(ASKED_ACTIONS).filter(isRememberableSignerPermission),
  ).toEqual([]);
});

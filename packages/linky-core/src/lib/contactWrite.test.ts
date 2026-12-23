import { createId, ShardDbError } from "@linky-fit/linksync";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { reportAppLog } from "../inspector/appLog";
import { runContactWrite } from "./contactWrite";

vi.mock("../inspector/appLog", () => ({ reportAppLog: vi.fn() }));

it("logs the raw error of a failed contact write and nothing for a stored one", async () => {
  const id = createId<"Contact">();

  await runContactWrite("save", id, Effect.void);
  expect(reportAppLog).not.toHaveBeenCalled();

  await runContactWrite(
    "save",
    id,
    Effect.fail(
      new ShardDbError({ table: "contact", message: "invalid name" }),
    ),
  );
  expect(reportAppLog).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      tag: "contacts.writeFailed",
      links: { contact: id },
      payload: { action: "save", error: "invalid name" },
    }),
  );
});

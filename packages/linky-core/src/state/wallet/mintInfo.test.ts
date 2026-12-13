import { expect, it } from "vitest";
import { deletedMintInfoRows, isMintDeleted } from "./mintInfo";

it("remembers removal even for a preset whose info never loaded", () => {
  const mint = "https://offline.example";
  const rows = deletedMintInfoRows([], mint);
  expect(isMintDeleted(rows, mint + "/")).toBe(true);
});

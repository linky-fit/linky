import { readFileSync } from "node:fs";
import type { ScopeDefinition } from "../core";
import { linkyScopes } from "./index";

const c = (s: string) => `\`${s}\``;
const row = (s: string, d: ScopeDefinition<string>) => {
  const owner =
    d.owner === "app"
      ? c("AppOwner")
      : `${c("ShardOwner")} ${c(`["${s}", ${d.rotation ? "n" : 0}]`)}`;
  const rot =
    d.owner === "shard" && d.rotation
      ? `${d.rotation.maxBytes / 1024} KiB or ${d.rotation.maxMutations} mutations`
      : "no";
  const fgt =
    d.owner === "shard" && d.forget !== "never"
      ? `keep newest ${d.forget.keepNewest}`
      : "never";
  return `| ${c(s)} | ${owner} | ${d.tables.map(c).join(", ")} | ${rot} | ${fgt} |`;
};

describe("linkyScopes", () => {
  it("is rendered as the scope table in docs/concepts.md", () => {
    const md = readFileSync(
      new URL("../../docs/concepts.md", import.meta.url),
      "utf8",
    ).replace(/ +/g, " ");
    for (const [s, d] of Object.entries(linkyScopes))
      expect(md).toContain(row(s, d));
  });
});

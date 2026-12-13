import { cp, writeFile } from "node:fs/promises";

type Manifest = Record<string, unknown> & {
  name: string;
  version: string;
  exports: Record<string, string>;
  dependencies: Record<string, string>;
};
const PUBLISHED = new Set([
  "@linky-fit/linkshu",
  "@linky-fit/linkstr",
  "@linky-fit/linkauth",
]);
export async function prepareNpmPackage(s: Manifest) {
  const exports = Object.fromEntries(
    Object.entries(s.exports).map(([k, p]) => {
      const out = p.replace(/^\.\/src\//, "./").replace(/\.ts$/, "");
      return [k, { types: `${out}.d.ts`, import: `${out}.js` }];
    }),
  );
  const dependencies = Object.fromEntries(
    Object.entries(s.dependencies).map(([k, r]) => {
      if (!r.startsWith("workspace:")) return [k, r];
      if (!PUBLISHED.has(k)) throw new Error(`${k} is not published to npm`);
      return [k, s.version];
    }),
  );
  const manifest = {
    ...s,
    main: "./index.js",
    types: "./index.d.ts",
    exports,
    files: ["**/*.js", "**/*.d.ts", "README.md", "LICENSE", "docs"],
    dependencies,
    publishConfig: { access: "public", registry: "https://registry.npmjs.org" },
  };
  await Promise.all([
    writeFile("dist/package.json", `${JSON.stringify(manifest, null, 2)}\n`),
    cp("README.md", "dist/README.md"),
    cp("../../LICENSE", "dist/LICENSE"),
    cp("docs", "dist/docs", { recursive: true }),
  ]);
}

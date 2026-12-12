import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

const parse = (rel: string) => {
  const url = new URL(rel, import.meta.url);
  return ts.createSourceFile(
    url.pathname,
    readFileSync(url, "utf8"),
    ts.ScriptTarget.Latest,
  );
};

test("every public component has exactly one book entry", () => {
  const components = parse(
    "../../../packages/ui/src/index.ts",
  ).statements.flatMap((n) =>
    ts.isExportDeclaration(n) &&
    !n.isTypeOnly &&
    n.exportClause &&
    ts.isNamedExports(n.exportClause)
      ? n.exportClause.elements
          .filter((el) => !el.isTypeOnly && /^[A-Z]/u.test(el.name.text))
          .map((el) => el.name.text)
      : [],
  );
  const entries = parse("./sections.tsx").statements.flatMap((s) =>
    ts.isVariableStatement(s)
      ? s.declarationList.declarations.flatMap((d) =>
          ts.isIdentifier(d.name) &&
          d.name.text === "sections" &&
          d.initializer &&
          ts.isArrayLiteralExpression(d.initializer)
            ? d.initializer.elements.flatMap((el) =>
                ts.isArrayLiteralExpression(el) &&
                el.elements[1] &&
                ts.isObjectLiteralExpression(el.elements[1])
                  ? el.elements[1].properties.flatMap((p) =>
                      (ts.isPropertyAssignment(p) ||
                        ts.isMethodDeclaration(p) ||
                        ts.isShorthandPropertyAssignment(p)) &&
                      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
                        ? [p.name.text]
                        : [],
                    )
                  : [],
              )
            : [],
        )
      : [],
  );
  expect(entries.sort()).toEqual(components.sort());
});

import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

const parseTs = (url: URL) =>
  ts.createSourceFile(
    url.pathname,
    readFileSync(url, "utf8"),
    ts.ScriptTarget.Latest,
  );

const sectionFileNames = (): string[] => {
  const indexSource = parseTs(new URL("./sections/index.ts", import.meta.url));
  const importPathByIdent = new Map<string, string>();
  let sectionNames: string[] = [];

  for (const stmt of indexSource.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.importClause?.namedBindings &&
      ts.isNamedImports(stmt.importClause.namedBindings)
    ) {
      for (const spec of stmt.importClause.namedBindings.elements) {
        importPathByIdent.set(spec.name.text, stmt.moduleSpecifier.text);
      }
    }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === "componentSections" &&
          decl.initializer &&
          ts.isArrayLiteralExpression(decl.initializer)
        ) {
          sectionNames = decl.initializer.elements
            .filter(ts.isIdentifier)
            .map((el) => el.text);
        }
      }
    }
  }

  return sectionNames.map((name) => {
    const specifier = importPathByIdent.get(name);
    if (!specifier) throw new Error(`Missing import for section ${name}`);
    return specifier;
  });
};

const entryNamesInSection = (specifier: string): string[] => {
  const source = parseTs(
    new URL(
      `./sections/${specifier.replace(/^\.\//u, "")}.tsx`,
      import.meta.url,
    ),
  );
  const names: string[] = [];
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (
        !decl.initializer ||
        !ts.isObjectLiteralExpression(decl.initializer)
      ) {
        continue;
      }
      for (const prop of decl.initializer.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isIdentifier(prop.name) &&
          prop.name.text === "entries" &&
          ts.isObjectLiteralExpression(prop.initializer)
        ) {
          for (const entry of prop.initializer.properties) {
            if (
              (ts.isPropertyAssignment(entry) ||
                ts.isMethodDeclaration(entry) ||
                ts.isShorthandPropertyAssignment(entry)) &&
              (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name))
            ) {
              names.push(entry.name.text);
            }
          }
        }
      }
    }
  }
  return names;
};

test("every public component has exactly one book entry", () => {
  const source = parseTs(
    new URL("../../../packages/ui/src/index.ts", import.meta.url),
  );
  const components = source.statements.flatMap((node) =>
    ts.isExportDeclaration(node) &&
    !node.isTypeOnly &&
    node.exportClause &&
    ts.isNamedExports(node.exportClause)
      ? node.exportClause.elements
          .filter((item) => !item.isTypeOnly && /^[A-Z]/u.test(item.name.text))
          .map((item) => item.name.text)
      : [],
  );
  const entries = sectionFileNames().flatMap(entryNamesInSection);
  expect(entries.sort()).toEqual(components.sort());
});

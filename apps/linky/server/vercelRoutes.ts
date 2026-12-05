import { Schema } from "effect";
import vercelJson from "../vercel.json";

const VercelConfig = Schema.Struct({
  outputDirectory: Schema.String,
  rewrites: Schema.Array(
    Schema.Struct({ source: Schema.String, destination: Schema.String }),
  ),
  headers: Schema.Array(
    Schema.Struct({
      source: Schema.String,
      headers: Schema.Array(
        Schema.Struct({ key: Schema.String, value: Schema.String }),
      ),
    }),
  ),
});

/** apps/linky/vercel.json, the web deployment's routing. */
export const vercelConfig = Schema.decodeUnknownSync(VercelConfig)(vercelJson);

/** A `source` as `vercel build` compiles it, which holds while sources use only literals, escaped dots and groups. */
const sourceRegExp = (source: string): RegExp => new RegExp(`^(?:${source})$`);

export type RouteTarget =
  | { readonly _tag: "Function"; readonly name: string }
  | { readonly _tag: "File"; readonly path: string }
  | { readonly _tag: "NotFound" };

/**
 * What the deployment answers for `pathname`, in Vercel's order: the header
 * rules, then a function or a file of the output directory, then the
 * rewrites (only to a file that exists), else 404.
 */
export const routeRequest = (
  pathname: string,
  {
    isFile,
    functions,
  }: {
    readonly isFile: (path: string) => boolean;
    readonly functions: ReadonlySet<string>;
  },
): { readonly target: RouteTarget; readonly headers: Headers } => {
  const headers = new Headers();
  for (const rule of vercelConfig.headers)
    if (sourceRegExp(rule.source).test(pathname))
      for (const { key, value } of rule.headers) headers.set(key, value);

  const functionName = pathname.match(/^\/api\/([^/]+)$/)?.[1];
  if (functionName !== undefined && functions.has(functionName))
    return { target: { _tag: "Function", name: functionName }, headers };
  const file = pathname === "/" ? "/index.html" : pathname;
  if (isFile(file)) return { target: { _tag: "File", path: file }, headers };
  for (const rewrite of vercelConfig.rewrites)
    if (
      sourceRegExp(rewrite.source).test(pathname) &&
      isFile(rewrite.destination)
    )
      return {
        target: { _tag: "File", path: rewrite.destination },
        headers,
      };
  return { target: { _tag: "NotFound" }, headers };
};

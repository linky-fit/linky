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

export const vercelConfig = Schema.decodeUnknownSync(VercelConfig)(vercelJson);
const matchSource = (source: string, p: string) =>
  new RegExp(`^(?:${source})$`).test(p);

export type RouteTarget =
  | { readonly _tag: "Function"; readonly name: string }
  | { readonly _tag: "File"; readonly path: string }
  | { readonly _tag: "NotFound" };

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
    if (matchSource(rule.source, pathname))
      for (const { key, value } of rule.headers) headers.set(key, value);

  const fn = pathname.match(/^\/api\/([^/]+)$/)?.[1];
  if (fn !== undefined && functions.has(fn))
    return { target: { _tag: "Function", name: fn }, headers };
  const file = pathname === "/" ? "/index.html" : pathname;
  if (isFile(file)) return { target: { _tag: "File", path: file }, headers };
  for (const r of vercelConfig.rewrites)
    if (matchSource(r.source, pathname) && isFile(r.destination))
      return { target: { _tag: "File", path: r.destination }, headers };
  return { target: { _tag: "NotFound" }, headers };
};

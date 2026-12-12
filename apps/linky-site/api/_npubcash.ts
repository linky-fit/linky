import { Schema } from "effect";
import type { SafeFetchResult } from "./_safeFetch.js";

export interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}
export interface ApiResponse {
  status: (code: number) => {
    json: (body: Record<string, unknown>) => void;
    send: (body: string) => void;
  };
  setHeader: (name: string, value: string) => void;
}

const defaultBase = "https://npub.linky.fit";
const JsonObj = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);

export const getFirstQueryValue = (
  v: string | string[] | undefined,
): string | null => (Array.isArray(v) ? v[0] : v)?.trim() || null;

export const parseJsonObject = (v: string): Record<string, unknown> | null => {
  const p = Schema.decodeUnknownOption(JsonObj)(v);
  return p._tag === "Some" ? p.value : null;
};

export const setJsonProxyHeaders = (res: ApiResponse): void => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
};

export const requireProxyGet = (req: ApiRequest, res: ApiResponse): boolean => {
  setJsonProxyHeaders(res);
  if (req.method === "GET") return true;
  res.setHeader("Allow", "GET");
  res.status(405).json({ error: "Method not allowed" });
  return false;
};

export const getNpubcashBaseUrl = (): URL =>
  URL.parse((process.env.NPUBCASH_BASE_URL ?? defaultBase).trim()) ??
  new URL(defaultBase);

export const getPublicOrigin = (req: ApiRequest): string =>
  `${getFirstQueryValue(req.headers?.["x-forwarded-proto"]) ?? "https"}://${getFirstQueryValue(req.headers?.host) ?? "linky.fit"}`;

export const sendProxyResult = (
  res: ApiResponse,
  result: SafeFetchResult,
): void => {
  setJsonProxyHeaders(res);
  const body = parseJsonObject(result.text);
  if (!body)
    return res
      .status(502)
      .json({ error: "Upstream response is not a JSON object" });
  res.status(result.status).send(JSON.stringify(body));
};

export const sendPublicProxyResult = (
  res: ApiResponse,
  result: SafeFetchResult,
): void => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  sendProxyResult(res, result);
};

export const sendProxyFailure = (res: ApiResponse): void => {
  res.status(502).json({ error: "Proxy fetch failed" });
};

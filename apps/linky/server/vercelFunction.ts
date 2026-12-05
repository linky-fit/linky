import type { IncomingMessage, ServerResponse } from "node:http";

/** The part of Vercel's Node request the functions in `api/` read. */
export interface VercelRequest {
  method: string;
  headers: IncomingMessage["headers"];
  query: Record<string, string>;
  body: Buffer;
}

/** The part of Vercel's Node response the functions in `api/` use. */
export interface VercelResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => {
    json: (body: unknown) => void;
    send: (body: string) => void;
  };
}

export type VercelHandler = (
  req: VercelRequest,
  res: VercelResponse,
) => Promise<void>;

/** Runs a function of `api/` on a plain Node request, for servers that have no Vercel in front. */
export const serveVercelFunction = async (
  handler: VercelHandler,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  const url = new URL(req.url ?? "", "http://localhost");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  await handler(
    {
      method: req.method ?? "",
      headers: req.headers,
      query: Object.fromEntries(url.searchParams),
      body: Buffer.concat(chunks),
    },
    {
      setHeader: (name, value) => {
        res.setHeader(name, value);
      },
      status: (code) => {
        res.statusCode = code;
        return {
          json: (body) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(body));
          },
          send: (body) => {
            res.end(body);
          },
        };
      },
    },
  );
};

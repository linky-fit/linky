import type { IncomingMessage, ServerResponse } from "node:http";

export interface VercelRequest {
  method: string;
  headers: IncomingMessage["headers"];
  query: Record<string, string>;
  body: Buffer;
}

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

export const serveVercelFunction = async (
  handler: VercelHandler,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  await handler(
    {
      method: req.method ?? "",
      headers: req.headers,
      query: Object.fromEntries(
        new URL(req.url ?? "", "http://localhost").searchParams,
      ),
      body: Buffer.concat(chunks),
    },
    {
      setHeader: (k, v) => void res.setHeader(k, v),
      status: (code) => {
        res.statusCode = code;
        return {
          json: (body) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(body));
          },
          send: (body) => void res.end(body),
        };
      },
    },
  );
};

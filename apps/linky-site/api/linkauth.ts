import {
  domainDocument,
  publicKeyOf,
} from "../../../packages/linkauth/src/server/index.js";
import type { ApiRequest, ApiResponse } from "./_npubcash.js";
import { demoCallback, requireDemoContext } from "./_demoAuth.js";

export default function handler(req: ApiRequest, res: ApiResponse) {
  const ctx = requireDemoContext("GET", req, res, true);
  if (!ctx) return;
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=60");
  res.status(200).json({
    ...domainDocument({
      audience: ctx.audience,
      name: "Linky auth demo",
      icon: `${ctx.audience}/icon.svg`,
      pubkey: publicKeyOf(ctx.secretKey),
      relays: ctx.relays,
      callbacks: [demoCallback(ctx.audience)],
    }),
  });
}

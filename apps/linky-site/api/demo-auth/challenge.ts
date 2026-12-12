import { createNonce } from "../../../../packages/linkauth/src/index.js";
import type { ApiRequest, ApiResponse } from "../_npubcash.js";
import * as D from "../_demoAuth.js";

export default function handler(req: ApiRequest, res: ApiResponse) {
  const ctx = D.requireDemoContext("GET", req, res);
  if (!ctx) return;
  const nonce = createNonce();
  res.setHeader(
    "Set-Cookie",
    D.nonceCookie(
      ctx.audience,
      D.signedNonce(ctx.secretKey, nonce),
      D.NONCE_TTL_SECONDS,
    ),
  );
  res.status(200).json({ nonce });
}

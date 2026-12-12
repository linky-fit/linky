import { verifyLinkauth } from "../../../../packages/linkauth/src/server/index.js";
import type { ApiResponse } from "../_npubcash.js";
import {
  finishAuth,
  readNonceCookie,
  requireDemoContext,
  type DemoAuthRequest,
} from "../_demoAuth.js";

export default function handler(req: DemoAuthRequest, res: ApiResponse) {
  const ctx = requireDemoContext("POST", req, res);
  if (!ctx) return;
  const nonce = readNonceCookie(req, ctx.secretKey);
  if (nonce === null) return res.status(401).json({ error: "login-failed" });
  const assertion =
    typeof req.body === "object" && req.body !== null && "assertion" in req.body
      ? req.body.assertion
      : null;
  finishAuth(
    res,
    ctx.audience,
    verifyLinkauth(assertion, { audience: ctx.audience, nonce }),
  );
}

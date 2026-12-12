import {
  receiveLinkauth,
  type LinkauthQueryPool,
} from "../../../../packages/linkauth/src/server/index.js";
import type { ApiResponse } from "../_npubcash.js";
import {
  finishAuth,
  readNonceCookie,
  requireDemoContext,
  type DemoAuthRequest,
} from "../_demoAuth.js";

export const createReceiveHandler =
  (pool?: LinkauthQueryPool) =>
  async (req: DemoAuthRequest, res: ApiResponse) => {
    const ctx = requireDemoContext("POST", req, res, true);
    if (!ctx) return;
    const nonce = readNonceCookie(req, ctx.secretKey);
    if (nonce === null) return res.status(401).json({ error: "login-failed" });
    const result = await receiveLinkauth({
      ...ctx,
      nonce,
      maxWaitMs: 3000,
      ...(pool === undefined ? {} : { pool }),
    });
    if (!result.ok && result.reason === "not-delivered")
      return res.status(202).json({ status: "pending" });
    finishAuth(res, ctx.audience, result);
  };

export default createReceiveHandler();

import {
  getLightningAddressRequestUrl,
  isLightningAddress,
} from "../../../packages/linkshu/src/lnurl/lightningAddress.js";
import * as N from "./_npubcash.js";
import { isAllowedTarget, safeFetch } from "./_safeFetch.js";

const allowedUrl = (raw: string): URL | null => {
  const url = URL.parse(raw);
  return url && isAllowedTarget(url) ? url : null;
};

export default async function handler(req: N.ApiRequest, res: N.ApiResponse) {
  if (!N.requireProxyGet(req, res)) return;
  const address = N.getFirstQueryValue(req.query?.address)?.toLowerCase();
  const endpoint =
    address && isLightningAddress(address)
      ? allowedUrl(getLightningAddressRequestUrl(address))
      : null;
  if (!endpoint)
    return res.status(400).json({ error: "Invalid lightning address" });
  const amount = N.getFirstQueryValue(req.query?.amount);
  if (amount && !/^\d{1,15}$/.test(amount))
    return res.status(400).json({ error: "Invalid amount" });
  try {
    const payRequest = await safeFetch(endpoint);
    if (!amount) return N.sendProxyResult(res, payRequest);
    const cbRaw = N.parseJsonObject(payRequest.text)?.callback;
    const callback = typeof cbRaw === "string" ? allowedUrl(cbRaw) : null;
    if (!callback)
      return res
        .status(502)
        .json({ error: "LNURL callback missing or not allowed" });
    callback.searchParams.set("amount", amount);
    const comment = N.getFirstQueryValue(req.query?.comment);
    if (comment) callback.searchParams.set("comment", comment.slice(0, 1000));
    N.sendProxyResult(res, await safeFetch(callback));
  } catch {
    N.sendProxyFailure(res);
  }
}

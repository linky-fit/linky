type StrMap = Record<string, string | readonly string[] | undefined>;
interface RelayRequest {
  readonly method?: string | undefined;
  readonly query?: StrMap | undefined;
  readonly headers: StrMap;
}
interface RelayResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => {
    json: (body: Record<string, unknown>) => void;
    send: (body: string) => void;
  };
}
const ALLOWED = /^(?:accounts|accounts\/[A-Za-z0-9_-]{1,128}\/transactions)$/u;
const PARAMS = ["fromDate", "toDate", "page", "size"] as const;
const first = (v: string | readonly string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;
export const createMonetaRelay =
  (fetchFn: typeof fetch = fetch) =>
  async (req: RelayRequest, res: RelayResponse) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET")
      return res.status(405).json({ error: "method_not_allowed" });
    const raw = req.query?.path;
    const path = (
      typeof raw === "string" ? raw : Array.isArray(raw) ? raw.join("/") : ""
    ).replace(/^\/+|\/+$/gu, "");
    if (!ALLOWED.test(path))
      return res.status(404).json({ error: "not_found" });
    const auth = first(req.headers.authorization)?.trim() ?? "";
    if (!/^Bearer\s+\S{8,800}$/iu.test(auth))
      return res.status(401).json({ error: "unauthorized" });
    const orig = (
      process.env.MONETA_API_ORIGIN ?? "https://api.moneta.cz"
    ).replace(/\/+$/u, "");
    const url = new URL(`/api/v4/vip/aisp/my/${path}`, orig);
    for (const k of PARAMS) {
      const v = first(req.query?.[k]);
      if (v !== undefined) url.searchParams.set(k, v);
    }
    try {
      const up = await fetchFn(url, {
        headers: { Authorization: auth, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      res.setHeader(
        "Content-Type",
        up.headers.get("content-type") ?? "application/json",
      );
      res.status(up.status).send(await up.text());
    } catch {
      res.status(502).json({ error: "upstream_unreachable" });
    }
  };
export default createMonetaRelay();

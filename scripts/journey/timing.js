// Delays/logs mint requests and times a tap for `bun run journey latency|time` (no trailing semicolon).
async (page, { mints, delayMs, tap, until }) => {
  const ctx = page.context();
  const st = (ctx.journeyMint ??= { delayMs: 0, requests: [] });
  if (!st.routed) {
    st.routed = true;
    await ctx.route((u) => mints.includes(u.origin) && u.pathname.startsWith("/v1/"), async (route) => {
      const req = route.request();
      const e = { at: Date.now(), method: req.method(), path: req.url().replace(/^\w+:\/\/[^/]+/, "").split("?")[0] };
      st.requests.push(e);
      await page.waitForTimeout(st.delayMs);
      const res = await route.fetch().catch(() => null);
      e.ms = Date.now() - e.at; e.status = res?.status() ?? null;
      await (res ? route.fulfill({ response: res }) : route.abort());
    });
  }
  if (delayMs !== undefined) st.delayMs = delayMs;
  if (!tap) return { mintDelayMs: st.delayMs };
  const from = Date.now();
  await tap.click();
  while (!(await until.isVisible())) if (Date.now() - from > 120_000) throw new Error("the awaited element never showed");
  return { ms: Date.now() - from, mintDelayMs: st.delayMs, mintRequests: st.requests.filter(({ at }) => at >= from).map(({ at, ...r }) => ({ atMs: at - from, ...r })) };
}
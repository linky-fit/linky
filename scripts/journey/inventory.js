// Origin storage inventory for `bun run journey inventory` (no trailing semicolon).
async (page) =>
  JSON.stringify(await page.evaluate(async () => {
    const safe = async (fn) => { try { return await fn(); } catch (e) { return `ERROR ${e?.name}: ${e?.message}`; } };
    const walk = async (dir, d) => {
      const out = [];
      for await (const [name, h] of dir.entries())
        out.push(h.kind === "file" ? { name, size: await safe(async () => (await h.getFile()).size) } : { name, children: d > 0 ? await safe(() => walk(h, d - 1)) : "…" });
      return out.sort((a, b) => a.name.localeCompare(b.name));
    };
    const w = (x) => x && { url: x.scriptURL, state: x.state };
    return {
      url: location.href, at: new Date().toISOString(),
      entryScripts: [...document.querySelectorAll('script[type="module"][src]')].map((s) => new URL(s.src).pathname),
      serviceWorkers: await safe(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => ({ active: w(r.active), waiting: w(r.waiting), installing: w(r.installing) }))),
      opfs: await safe(async () => walk(await navigator.storage.getDirectory(), 2)),
      localStorageKeys: Object.keys(localStorage).sort(),
      indexedDB: await safe(async () => (await indexedDB.databases()).map((d) => `${d.name} v${d.version}`).sort()),
      caches: await safe(() => caches.keys()), persisted: await safe(() => navigator.storage.persisted()),
    };
  }))
// Read-only inspector log dump for `bun run journey inspector` (no trailing semicolon).
async (page, { tag }) =>
  page.evaluate(async (wanted) => {
    const inspectorEnabled = localStorage.getItem("linky.inspector_enabled") === "true";
    const logsEnabled = localStorage.getItem("linky.inspector_logs_enabled") === "true";
    const readIdb = () => new Promise((res) => {
      const o = indexedDB.open("linky.inspector_logs", 1);
      o.onupgradeneeded = () => { if (!o.result.objectStoreNames.contains("rows")) o.result.createObjectStore("rows", { keyPath: "id" }); };
      o.onerror = () => res([]);
      o.onsuccess = () => {
        const db = o.result;
        if (!db.objectStoreNames.contains("rows")) return (db.close(), res([]));
        const r = db.transaction("rows", "readonly").objectStore("rows").getAll();
        r.onsuccess = () => (db.close(), res(Array.isArray(r.result) ? r.result : []));
        r.onerror = () => (db.close(), res([]));
      };
    });
    const all = !logsEnabled && window.__linkyE2E?.inspectorRows ? window.__linkyE2E.inspectorRows() : await readIdb();
    const hit = wanted ? all.filter((r) => r?.tag === wanted || r?.channel === wanted) : all;
    return { inspectorEnabled, logsEnabled, total: all.length, matched: hit.length, rows: hit.slice(-100).map(({ at, channel, tag: t, summary, payload }) => ({ at, channel, tag: t, summary, payload })) };
  }, tag ?? null)
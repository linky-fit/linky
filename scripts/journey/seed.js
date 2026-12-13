// Seeds a journey device's Evolu DB with heavy history + proofs (no trailing semicolon).
async (page, { history, proofs, hookedOrigin }) => {
  const t0 = Date.now();
  if (!(await page.evaluate(() => Boolean(window.__linkyE2E)))) throw new Error(`window.__linkyE2E is missing. Seed on ${hookedOrigin} or the release origin, then restore elsewhere.`);
  const summary = await page.evaluate(async ({ history, proofs }) => {
    const h = window.__linkyE2E;
    const seeded = await h.seedAccountHistory(history);
    const idx = (await h.shardRows("meta", "shardPointer")).find((r) => r.scope === "cashu")?.index ?? 0;
    const ownerId = await h.shardOwnerId("cashu", idx);
    await Promise.all(proofs.map(({ dleq, ...p }) => h.upsert("cashuProof", { ...p, ...(dleq === null ? {} : { dleq }), state: "available" }, ownerId)));
    return seeded;
  }, { history, proofs });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("Available balance").waitFor({ timeout: 60_000 });
  const syncOwners = await page.evaluate(async () => (await window.__linkyE2E.syncOwnerIds()).length);
  return { ...summary, syncOwners, rows: { ...summary.rows, availableProofs: proofs.length }, balanceSat: proofs.reduce((s, { amount }) => s + amount, 0), seededMs: Date.now() - t0 };
}
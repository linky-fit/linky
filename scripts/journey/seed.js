// Seeds a journey device's Evolu database with a heavy multi-shard history and spendable proofs, for `bun run journey seed <device>`.
// playwright-cli calls this file as one expression, so it ends without a semicolon.
async (page, { history, proofs, hookedOrigin }) => {
  const startedAt = Date.now();
  if (!(await page.evaluate(() => Boolean(window.__linkyE2E)))) {
    throw new Error(
      `window.__linkyE2E is missing on this origin. Seed on Linky with test hooks (${hookedOrigin}) or the release origin, then restore the recovery seed elsewhere.`,
    );
  }

  const summary = await page.evaluate(
    async ({ history, proofs }) => {
      const hooks = window.__linkyE2E;
      const seeded = await hooks.seedAccountHistory(history);
      const pointers = await hooks.shardRows("meta", "shardPointer");
      const cashuIndex = pointers.find((row) => row.scope === "cashu")?.index ?? 0;
      const ownerId = await hooks.shardOwnerId("cashu", cashuIndex);
      await Promise.all(
        proofs.map(({ dleq, ...proof }) =>
          hooks.upsert(
            "cashuProof",
            { ...proof, ...(dleq === null ? {} : { dleq }), state: "available" },
            ownerId,
          ),
        ),
      );
      return seeded;
    },
    { history, proofs },
  );

  // Cold-boot the app over the seeded shards so subscriptions match a real restart.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("Available balance").waitFor({ timeout: 60_000 });
  const syncOwners = await page.evaluate(async () =>
    (await window.__linkyE2E.syncOwnerIds()).length,
  );
  return {
    ...summary,
    syncOwners,
    rows: { ...summary.rows, availableProofs: proofs.length },
    balanceSat: proofs.reduce((sum, { amount }) => sum + amount, 0),
    seededMs: Date.now() - startedAt,
  };
}

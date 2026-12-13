import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";

export const listEnv = (k: string, fb: string) =>
  (process.env[k] ?? fb).split(",").filter(Boolean);
export const median = (vs: ReadonlyArray<number>) =>
  [...vs].sort((a, b) => a - b)[Math.floor(vs.length / 2)] ?? NaN;
export const throttleCpu = async (page: Page, rate: number) => {
  if (rate > 1)
    await (
      await page.context().newCDPSession(page)
    ).send("Emulation.setCPUThrottlingRate", { rate });
};
export const writeBenchResult = async (prefix: string, data: unknown) => {
  const dir = path.join(import.meta.dirname, "results");
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, `${prefix}-${new Date().toISOString()}.json`),
    JSON.stringify(data, null, 2),
  );
};

import type { LightningFeeProbeResult } from "@linky-fit/linkshu";
import { Result } from "effect";
import { useEffect, useState } from "react";
import type { ProbeLightningFee as Probe } from "../../state/linkshu/commands";
import * as Mint from "../../utils/mint";

const failedAt = new Map<string, number>();
type State = LightningFeeProbeResult | "failed" | "pending";
const pick = (m: string) =>
  Mint.isTestMintUrl(m)
    ? null
    : (Mint.PRODUCTION_MINTS.map(Mint.normalizeMintUrl).find((c) => c !== m) ??
      null);
export const useLightningFeeProbe = (
  probe: Probe | null,
  mint: string | null,
) => {
  const [byMint, setByMint] = useState<Record<string, State>>({});
  useEffect(() => {
    if (!probe || !mint || byMint[mint]) return;
    const set = (v: State) => setByMint((p) => ({ ...p, [mint]: v }));
    const at = failedAt.get(mint);
    const probeMint =
      at != null && Date.now() - at < 600_000 ? null : pick(mint);
    if (!probeMint) return set("failed");
    const fail = () => {
      failedAt.set(mint, Date.now());
      set("failed");
    };
    set("pending");
    void probe({ mint, probeMint }).then(
      (o) => (Result.isSuccess(o) ? set(o.success) : fail()),
      fail,
    );
  }, [byMint, mint, probe]);
  return (mint ? byMint[mint] : undefined) ?? ("pending" as const);
};

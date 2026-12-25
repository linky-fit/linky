import { resolveMintIcon } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useCallback, useState } from "react";

/** Mint icons as Linky picks them, skipping the ones that failed to load here. */
export const useMintIcons = () => {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const mintIcon = useCallback(
    (mint: string | null) => resolveMintIcon(mint, null, failed),
    [failed],
  );
  const markFailed = useCallback(
    (url: string) =>
      setFailed((prev) => (prev.has(url) ? prev : new Set(prev).add(url))),
    [],
  );
  return { mintIcon, markFailed };
};

export type MintIcons = ReturnType<typeof useMintIcons>;

import { nowSeconds } from "../utils/time";
export interface ReceivingMintBookkeeping {
  readonly isMintDeleted: (mintUrl: string) => boolean;
  readonly mintInfoByUrl: ReadonlyMap<
    string,
    { readonly lastCheckedAtSec?: number | null | undefined }
  >;
  readonly refreshMintInfo: (mintUrl: string) => Promise<void> | void;
  readonly touchMintInfo: (mintUrl: string, nowSec: number) => void;
}
export const touchReceivingMint = (
  mint: string,
  {
    isMintDeleted,
    mintInfoByUrl,
    refreshMintInfo,
    touchMintInfo,
  }: ReceivingMintBookkeeping,
): void => {
  const cleaned = mint.trim().replace(/\/+$/, "");
  if (!cleaned || isMintDeleted(cleaned)) return;
  const existing = mintInfoByUrl.get(cleaned);
  touchMintInfo(cleaned, nowSeconds());
  if (existing && !existing.lastCheckedAtSec) void refreshMintInfo(cleaned);
};

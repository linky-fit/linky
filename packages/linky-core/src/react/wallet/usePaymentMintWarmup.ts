import type { MintBalance } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect } from "react";
import type { WarmCashuMint } from "../../state/linkshu/commands";
import { platformAtom } from "../../state/platform";
import { scanIsOpenAtom } from "../../state/shell/scan";

const ROUTES = /^(manual|contact|lnAddress|lnInvoice)Pay$|^cashuTokenEmit$/;
export const usePaymentMintWarmup = (p: {
  readonly mintBalances: ReadonlyArray<MintBalance>;
  readonly routeKind: string;
  readonly warmCashuMint: WarmCashuMint | null;
}) => {
  const active = useAtomValue(scanIsOpenAtom) || ROUTES.test(p.routeKind);
  const { lifecycle } = useAtomValue(platformAtom);
  const { mintBalances: bals, warmCashuMint: warm } = p;
  useEffect(() => {
    if (!active || !warm || !lifecycle.isOnline()) return;
    for (const { mint, amount } of bals)
      if (amount > 0) void warm(mint).catch(() => {});
  }, [active, bals, lifecycle, warm]);
};

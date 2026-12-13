import type { OperationId, StoredProof } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import * as CT from "../../lib/cashuTransfers";
import * as TM from "../../lib/testMintGate";
import { getCashuTokenMessageInfo as getInfo } from "../../lib/tokenMessageInfo";
import * as RM from "../../state/linkshu/readModel";
import { allowTestMintsAtom } from "../../state/session/settings";
import { defaultMintAtom } from "../../state/wallet/defaultMint";
import { planDefaultMintMove } from "../../state/wallet/moveFunds";
import { walletOpRunningAtom } from "../../state/wallet/opQueue";
import { formatMintHost, normalizeMintUrl as norm } from "../../utils/mint";
import { useAsyncAtom } from "../helpers";
import { useTranslation } from "../shell";

export const useWalletInventory = () => {
  const allow = useAtomValue(allowTestMintsAtom);
  const read = useAsyncAtom(RM.walletReadModelAtom);
  const m = read ?? RM.emptyReadModel;
  return useMemo(() => {
    const def = m.operations.filter(CT.isShownDeferredReceive);
    return {
      ...m,
      balances: TM.visibleWalletBalances(m.balances, allow),
      deferredReceives: TM.withoutHiddenTestMints(def, allow),
      loaded: read !== null,
      proofs: TM.withoutHiddenTestMints(m.unspentProofs, allow),
    };
  }, [allow, m, read]);
};
type Inv = ReturnType<typeof useWalletInventory>;
const NO_PROOFS: ReadonlyArray<StoredProof> = [];
export const useOperationProofs = (id: OperationId) =>
  useAsyncAtom(RM.operationProofsAtom(id)) ?? NO_PROOFS;
export const usePendingSendsSpentProofs = () =>
  useAsyncAtom(RM.pendingSendsSpentProofsAtom) ?? NO_PROOFS;
export const useWalletBalance = (m: string) =>
  useWalletBalanceOf(useWalletInventory(), m);
export const useWalletBalanceOf = ({ balances: b }: Inv, main: string) => {
  const { t } = useTranslation();
  const def = useAtomValue(defaultMintAtom);
  const { spendable: bal, total, perMint } = b;
  const plan = planDefaultMintMove(perMint, def, main);
  const mint = norm(def ?? main);
  const host = mint && plan ? formatMintHost(mint) : null;
  const lbl = host ? t("cashuMeltToMainMint").replace("{mint}", host) : null;
  return {
    canPayWithCashu: bal > 0,
    cashuBalance: bal,
    cashuBalanceAfterMelt: Math.max(bal, plan?.maxBalanceAfterMove ?? 0),
    cashuHasMultipleAcceptedMints:
      new Set(perMint.map((m) => norm(m.mint))).size > 1,
    cashuIsBusy: useAtomValue(walletOpRunningAtom),
    cashuMeltToMainMintButtonLabel: lbl,
    cashuTotalBalance: total,
    mintBalances: perMint,
  };
};
export const useCashuTokenMessageInfo = () =>
  useCashuTokenMessageInfoOf(useWalletInventory());
export const useCashuTokenMessageInfoOf = (inv: Inv) => {
  const allow = useAtomValue(allowTestMintsAtom);
  const { unspentProofs: u, operations: o, transfers: x } = inv;
  return useMemo(() => {
    const taken = CT.takenTokenProofs(x, o);
    const sent = CT.sentTokenClaims(x, u);
    const recv = CT.receivedTokenProofs(x);
    return (s: string) => getInfo(s, taken, allow, sent, recv);
  }, [allow, o, u, x]);
};

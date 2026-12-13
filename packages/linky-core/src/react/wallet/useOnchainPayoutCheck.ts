import { esploraApiUrl, makeEsploraClient } from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { reportAppLog } from "../../inspector/appLog";
import { checkOnchainPayouts } from "../../lib/onchainPayouts";
import { runWrite } from "../../lib/storeWrite";
import { onchainTransfersAtom } from "../../state/wallet/onchainTransfers";
import { useRegistry } from "../helpers";
import { useOnchainTransfersRepository } from "../useLinksync";

type Repo = ReturnType<typeof useOnchainTransfersRepository>;
type Txs = NonNullable<ReturnType<typeof onchainTransfersAtom.read>>;
const runCheck = async (repo: Repo, txs: Txs, addr: string, url: string) => {
  const baseUrl = esploraApiUrl(url);
  const esplora = makeEsploraClient({ baseUrl, fetch: (u) => fetch(u) });
  const checks = await Effect.runPromise(
    checkOnchainPayouts(txs, addr, esplora),
  );
  for (const { id, check: c } of checks) {
    const links = { onchainTransfer: id };
    if (c._tag !== "found") {
      const miss = "No payout of the on-chain send on chain yet";
      const err = `Could not look up the payout address: ${c._tag === "failed" ? c.message : ""}`;
      const summary = c._tag === "failed" ? err : miss;
      const tag = "onchainTransfer.payoutChecked";
      reportAppLog({ tag, summary, links, payload: c });
      continue;
    }
    const w = await runWrite(repo.update(id, { payoutTxid: c.txid }));
    const tail = w.ok ? `: ${c.txid}` : ` but could not store it: ${w.error}`;
    const summary = `Found the payout of the on-chain send on chain${tail}`;
    const payload = { txid: c.txid, stored: w.ok };
    const tag = "onchainTransfer.payoutFound";
    reportAppLog({ tag, summary, links, payload });
  }
};
export const useOnchainPayoutCheck = () => {
  const reg = useRegistry();
  const repo = useOnchainTransfersRepository();
  return (addr: string, url: string) =>
    void runCheck(repo, reg.get(onchainTransfersAtom) ?? [], addr, url);
};

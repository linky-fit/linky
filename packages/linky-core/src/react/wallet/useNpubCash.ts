import { useEffect, type RefObject } from "react";
import { touchReceivingMint } from "../../lib/receivingMint";
import type { PushToastOptions } from "../../state/shell/toasts";
import type { DefaultMintChoice } from "../../state/wallet/defaultMint";
import * as N from "../../state/wallet/npubCash";
import { normalizeMintUrl } from "../../utils/mint";
import { parseNpubCashProfileInfo } from "../../utils/npubCashInfo";
import { useOwnedLightningAddresses as useOwnedLn } from "../profile/useOwnedLightningAddresses";
import { useLatest } from "../useLatest";
import * as UI from "./paymentUi";

const syncedA = N.npubCashSyncedMintAtom;
type OwnedLn = Omit<Parameters<typeof useOwnedLn>[0], "enabled">;
interface Params extends Omit<UI.ReceiveUiParams, "logPaymentEvent">, OwnedLn {
  copyText: (v: string) => Promise<void>;
  defaultMintChoice: DefaultMintChoice;
  maybeShowPwaNotification: (a: string, b: string, c?: string) => Promise<void>;
  networkEnabled: boolean;
  npubCashInfoInFlightRef: RefObject<boolean>;
  npubCashInfoLoadedAtMsRef: RefObject<number>;
  npubCashInfoLoadedForNpubRef: RefObject<string | null>;
  profileNetworkEnabled?: boolean;
  pushToast: (m: string, o?: PushToastOptions) => void;
  routeKind: string;
  setStatus: UI.SetStatus;
  suggestDefaultMint: (mint: string) => void;
}
export const useNpubCash = (p: Params) => {
  const { currentNpub: npub, currentNsec: nsec, serverUrl: url } = p;
  const net = p.networkEnabled;
  const profNet = p.profileNetworkEnabled ?? true;
  const isTopup = p.routeKind === "topupInvoice";
  const reg = UI.useRegistry();
  const ref = useLatest({ p, cmd: UI.useAsyncAtom(N.npubCashCommandsAtom) });
  useEffect(() => {
    if (!profNet || !p.defaultMintChoice.chosen) return;
    const mint = normalizeMintUrl(p.defaultMintChoice.mint ?? "");
    if (!mint || reg.get(syncedA) === mint) return;
    reg.set(syncedA, mint);
    const args = { currentNpub: npub, currentNsec: nsec, mint, serverUrl: url };
    void N.updateNpubCashMint(args).catch(() => reg.set(syncedA, null));
  }, [npub, nsec, p.defaultMintChoice, profNet, reg, url]);
  useOwnedLn({ ...p, enabled: profNet });
  useEffect(() => {
    if (!net || (!isTopup && (!npub || !nsec))) return;
    const ac = new AbortController();
    const s0 = ref.current.p;
    const busy = s0.npubCashInfoInFlightRef;
    const at = s0.npubCashInfoLoadedAtMsRef;
    const forNpub = s0.npubCashInfoLoadedForNpubRef;
    const stale =
      forNpub.current !== npub || Date.now() - at.current >= 600_000;
    if (npub && nsec && !busy.current && stale) {
      busy.current = true;
      void N.fetchNpubCashInfo(url, nsec, ac.signal)
        .then((info) => {
          if (!info || ac.signal.aborted) return;
          const { mintUrl } = parseNpubCashProfileInfo(info);
          if (mintUrl) ref.current.p.suggestDefaultMint(mintUrl);
          forNpub.current = npub;
          at.current = Date.now();
        })
        .catch(() => {})
        .finally(() => (busy.current = false));
    }
    const claim = () => {
      const { p: s, cmd: c } = ref.current;
      if (!s.networkEnabled || !c) return;
      const { formatDisplayedAmountParts: fp, setStatus: set, t } = s;
      const fast = s.routeKind === "topupInvoice";
      const copy = (tok: string) => [
        { label: t("copy"), onClick: () => void s.copyText(tok) },
      ];
      void c.claim(
        { fast },
        {
          onReceived: ({ amount: a, knownTokens, mint }) => {
            s.rememberCashuTokenKnown(...knownTokens);
            touchReceivingMint(mint, s);
            if (!fast) UI.showPaid(s, a, "paidReceived", { dir: "in" });
            const body = a > 0 ? UI.fmtAmt(fp, a) : t("cashuAccepted");
            void s.maybeShowPwaNotification(t("mints"), body, "cashu_claim");
          },
          onReceiveFailed: (d) => set(`${t("cashuAcceptFailed")}: ${d}`),
          onUnsaved: (tok) =>
            s.pushToast(t("npubCashClaimUnsaved"), { actions: copy(tok) }),
        },
      );
    };
    claim();
    const id = setInterval(claim, isTopup ? 5_000 : 30_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [isTopup, net, npub, nsec, ref, url]);
};

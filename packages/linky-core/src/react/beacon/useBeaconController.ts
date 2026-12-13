import { identityFromNsec, type NostrSecretKey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import * as BC from "../../lib/beaconContacts";
import { beaconTradeOfCashIntent } from "../../lib/beaconSettings";
import { NO_BEACON_PEERS, type BeaconStore } from "../../lib/beaconStore";
import { blockListAtom } from "../../state/contacts/blockList";
import { platformAtom } from "../../state/platform";
import { useCashIntent } from "../collaboration/useCashIntent";
import * as LS from "../useLinksync";

export interface BeaconKeyTableSource {
  readonly contacts: ReadonlyArray<BC.BeaconContact>;
  readonly secretKey: NostrSecretKey;
}
type Opts = { readonly keepRunningOnUnmount?: boolean };
const OFF = { supported: false, peers: NO_BEACON_PEERS, ownPubkey: null };

export const useBeaconKeyTable = (
  s: BeaconStore,
  { contacts: cs, secretKey: sk }: BeaconKeyTableSource,
  o?: Opts,
) => {
  const m = LS.useMessageRows();
  const c = LS.useConversationRows();
  const { kv } = useAtomValue(platformAtom);
  const k = o?.keepRunningOnUnmount ?? false;
  useEffect(() => {
    const t = setTimeout(
      () => s.setBeaconKeyTable(BC.beaconKeyTableFor(kv, sk, cs, c, m)),
      500,
    );
    return () => clearTimeout(t);
  }, [cs, c, kv, m, sk, s]);
  useEffect(() => (k ? undefined : () => s.setBeaconKeyTable(null)), [k, s]);
};

export const useBeaconController = (
  s: BeaconStore,
  nsec: string,
  openChat: (contactId: ContactId) => void,
  o?: Opts,
): BeaconKeyTableSource | null => {
  const id = useMemo(() => identityFromNsec(nsec), [nsec]);
  const snap = useSyncExternalStore(s.subscribeBeacon, s.getBeaconSnapshot);
  const ok = snap.permission !== "unsupported";
  const rows = LS.useContactRows();
  const bl = useAtomValue(blockListAtom);
  const own = id?.pubkey ?? null;
  const cs = useMemo(
    () => BC.beaconContactsFrom(rows, bl, own),
    [bl, own, rows],
  );
  const trade = beaconTradeOfCashIntent(useCashIntent().cashIntent);
  const k = o?.keepRunningOnUnmount ?? false;
  useEffect(() => {
    if (s.getBeaconSnapshot().trade !== trade) s.setBeaconTrade(trade);
  }, [trade, s]);
  useEffect(() => {
    const hidden = new Set(own ? [...bl, own] : bl);
    const peers = {
      contactIdByPubkey: new Map(cs.map((x) => [x.pubkey, x.id])),
      hidden,
    };
    s.setBeaconPeers({ supported: ok, peers, ownPubkey: own });
  }, [bl, cs, own, s, ok]);
  useEffect(() => (k ? undefined : () => s.setBeaconPeers(OFF)), [k, s]);
  useEffect(() => {
    const pk = snap.pendingOpen?.pubkey;
    const hit = pk && cs.find((x) => x.pubkey === pk);
    if (hit && s.takeBeaconPendingOpen()) openChat(hit.id);
  }, [cs, openChat, snap.pendingOpen, s]);
  const sk = ok && snap.enabled ? id?.secretKey : null;
  return useMemo(() => (sk ? { contacts: cs, secretKey: sk } : null), [cs, sk]);
};

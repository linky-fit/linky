import recommended from "@linky-fit/linky-site/recommended-relays.json";
import { RelayUrl } from "@linky-fit/linkstr";
import { BitcoinNetwork } from "@linky-fit/onchain-transfer";
import { Schema as S } from "effect";
const rec = S.decodeUnknownSync(
  S.Struct({ nostr: S.Array(S.String), evolu: S.Array(S.String) }),
)(recommended);
const env = import.meta.env;
const str = (v: string | undefined, fb: string) => v?.trim() || fb;
const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const envNostr = list(env.VITE_NOSTR_RELAYS);
export const appConfig = {
  nostrRelays: (envNostr.length ? envNostr : rec.nostr).filter(S.is(RelayUrl)),
  evoluRelayDefaults: list(env.VITE_EVOLU_SERVER_URLS),
  recommendedEvoluRelays: rec.evolu,
  mintUrl: str(env.VITE_MAIN_MINT_URL, "https://cashu.cz"),
  allowInsecureLocalhostRelays:
    env.VITE_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
  blossomServerUrl: str(
    env.VITE_BLOSSOM_SERVER_URL,
    "https://blossom.primal.net",
  ),
  network: S.decodeUnknownSync(BitcoinNetwork)(
    str(env.VITE_BITCOIN_NETWORK, "mainnet"),
  ),
  esploraUrl: str(env.VITE_ESPLORA_URL, "https://mempool.space/api"),
  explorerUrl: str(env.VITE_EXPLORER_URL, "https://mempool.space"),
};
export type AppConfig = typeof appConfig;

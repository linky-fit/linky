import recommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { RelayUrl } from "@linky-fit/linkstr";
import { Schema as S } from "effect";

const rec = S.decodeUnknownSync(
  S.Struct({ nostr: S.Array(S.String), evolu: S.Array(S.String) }),
)(recommendedRelays);
const list = (v?: string) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const env = import.meta.env;
const envNostr = list(env.VITE_NOSTR_RELAYS);
export const appConfig = {
  nostrRelays: (envNostr.length ? envNostr : rec.nostr).filter(S.is(RelayUrl)),
  evoluRelayDefaults: list(env.VITE_EVOLU_SERVER_URLS),
  recommendedEvoluRelays: rec.evolu,
  mintUrl: env.VITE_MAIN_MINT_URL?.trim() || "https://cashu.cz",
  allowInsecureLocalhostRelays:
    env.VITE_ALLOW_INSECURE_LOCALHOST_RELAYS === "1",
  blossomServerUrl:
    env.VITE_BLOSSOM_SERVER_URL?.trim() || "https://blossom.primal.net",
};
export type AppConfig = typeof appConfig;

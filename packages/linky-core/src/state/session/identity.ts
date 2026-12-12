import type { ProfileMetadata, Pubkey } from "@linky-fit/linkstr";
import { getInitialNostrIdentitySource } from "../../utils/storage";
import { keep, lazyStateAtom, platformAtom } from "../platform";
export type IdentityProfileCheck =
  | { kind: "none" }
  | { kind: "found"; metadata: ProfileMetadata }
  | { kind: "unchecked" };
export type IdentitySwitchTarget = "custom" | "default";
export type IdentityProfileSource = "linky" | "nostr";
export type NostrIdentitySource = "custom" | "derived";
export type PendingIdentitySwitch =
  | {
      phase: "checking" | "switching";
      npub: string;
      pubkey: Pubkey;
      target: IdentitySwitchTarget;
    }
  | {
      phase: "choosing";
      check: Exclude<IdentityProfileCheck, { kind: "none" }>;
      lightningAddress: string;
      linkyProfile: ProfileMetadata;
      npub: string;
      nsec: string;
      pubkey: Pubkey;
      target: IdentitySwitchTarget;
    };
export const nostrIdentitySourceAtom = lazyStateAtom<NostrIdentitySource>(
  (get) => getInitialNostrIdentitySource(get(platformAtom).kv),
);
export const pendingIdentitySwitchAtom = keep<PendingIdentitySwitch | null>(
  null,
);

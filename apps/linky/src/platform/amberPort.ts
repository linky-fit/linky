import type { Pubkey } from "@linky-fit/linkstr";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
export const amberStorage: SyncStorage | null = null;
export const modulePort: AmberPort | null = null;
export type Method = "SIGN_EVENT" | "NIP44_ENCRYPT" | "NIP44_DECRYPT";
export interface AmberPort {
  connect(permissions: string): Promise<string | null>;
  request(
    method: Method,
    payload: string,
    peer: string,
    user: Pubkey,
  ): Promise<string | null>;
}

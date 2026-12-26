import type { Pubkey } from "@linky-fit/linkstr";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
export const signerStorage: SyncStorage | null = null;
export const modulePort: Nip55Port | null = null;
export type Method = "SIGN_EVENT" | "NIP44_ENCRYPT" | "NIP44_DECRYPT";
export interface SignerApp {
  readonly label: string;
  readonly packageName: string;
  readonly certificate: string;
}
export interface Nip55Port {
  signers(): Promise<readonly SignerApp[]>;
  connect(
    packageName: string,
    certificate: string,
    permissions: string,
  ): Promise<string | null>;
  request(
    packageName: string,
    certificate: string,
    method: Method,
    payload: string,
    peer: string,
    user: Pubkey,
  ): Promise<string | null>;
}

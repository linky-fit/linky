import { requireOptionalNativeModule, type NativeModule } from "expo";
import type { CapacitorSecretStore } from "./capacitorSecretHandover";

declare class LinkyCapacitorSecretsModule extends NativeModule {
  read(): Promise<Record<string, string> | null>;
  clear(): Promise<boolean>;
}

/** modules/capacitor-secrets; null in a binary built without it. */
export const capacitorSecrets: CapacitorSecretStore | null =
  requireOptionalNativeModule<LinkyCapacitorSecretsModule>(
    "LinkyCapacitorSecrets",
  );

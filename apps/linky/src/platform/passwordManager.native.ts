import type { PasswordManagerSaveResult } from "./passwordManager.web";

export type { PasswordManagerSaveResult };

/** The phones' password managers take no secret from an app without a native module. */
export const triggerPasswordManagerSeedSave =
  async (): Promise<PasswordManagerSaveResult> => "unsupported";

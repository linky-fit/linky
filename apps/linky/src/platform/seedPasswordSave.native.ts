import type { PasswordManagerSaveResult } from "./seedPasswordSave";

export const saveSeedInPasswordManager = async (
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _args: { displayName: string; password: string },
): Promise<PasswordManagerSaveResult> => "unsupported";

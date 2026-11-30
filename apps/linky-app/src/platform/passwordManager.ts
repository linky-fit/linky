import {
  triggerPasswordManagerSeedSave as triggerBrowserPasswordManagerSeedSave,
  type PasswordManagerSaveResult,
} from "@linky-fit/linky/platform/passwordManager.web";
import { isNativePlatform } from "./runtime";

export type { PasswordManagerSaveResult };

export const triggerPasswordManagerSeedSave = async (
  params: Parameters<typeof triggerBrowserPasswordManagerSeedSave>[0],
): Promise<PasswordManagerSaveResult> => {
  if (isNativePlatform()) return "unsupported";
  return triggerBrowserPasswordManagerSeedSave(params);
};

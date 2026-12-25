import type { SignerApp } from "../platform/nip55Port";
import type { NewAccountDraft } from "@linky-fit/linky-core/lib/accountSetup";
import { createContext, useContext } from "react";

export interface ProfileDraft extends NewAccountDraft {
  readonly error: string | null;
}

export type RestoreResult =
  | "restored"
  | "empty"
  | "invalid"
  | "failed"
  | "secretsUnavailable";

export interface Onboarding {
  readonly busy: boolean;
  readonly draft: ProfileDraft | null;
  readonly createWithSigner: (app: SignerApp) => Promise<boolean>;
  /** Drafts a new account; false when no seed could be made. */
  readonly createAccount: () => Promise<boolean>;
  readonly setName: (name: string) => void;
  readonly shuffleAvatar: () => void;
  /** Takes a picked or captured photo, a JPEG `data:` URL uploaded when the profile is confirmed. */
  readonly setPhoto: (dataUrl: string) => void;
  readonly photoFailed: (error: unknown) => void;
  /** Offers the seed to the password manager, publishes the profile and signs in; the app restarts on success. */
  readonly confirmProfile: () => Promise<void>;
  /** Signs in with a backup; the app restarts on success. */
  readonly restore: (backup: string) => Promise<RestoreResult>;
}

export const OnboardingContext = createContext<Onboarding | null>(null);

export const useOnboarding = (): Onboarding => {
  const onboarding = useContext(OnboardingContext);
  if (onboarding === null) throw new Error("No OnboardingProvider");
  return onboarding;
};

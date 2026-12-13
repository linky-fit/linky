import {
  adoptAccount,
  type NewAccountDraft,
} from "@linky-fit/linky-core/lib/accountSetup";
import type {
  IdentitySecretsWrite,
  PlatformPorts,
} from "@linky-fit/linky-core/platform/ports";
import { createContext, useContext } from "react";
import { withTabLock } from "../platform/tabLock";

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
  readonly createAccount: () => Promise<boolean>;
  readonly setName: (name: string) => void;
  readonly shuffleAvatar: () => void;
  readonly setPhoto: (dataUrl: string) => void;
  readonly photoFailed: (error: unknown) => void;
  readonly confirmProfile: () => Promise<void>;
  readonly restore: (backup: string) => Promise<RestoreResult>;
}

export const OnboardingContext = createContext<Onboarding | null>(null);

export const useOnboarding = (): Onboarding => {
  const onboarding = useContext(OnboardingContext);
  if (onboarding === null) throw new Error("No OnboardingProvider");
  return onboarding;
};

export const adoptAccountAlone = (
  ports: Pick<PlatformPorts, "secrets" | "kv">,
  secrets: IdentitySecretsWrite,
  restored: boolean,
) =>
  withTabLock("linky.adoptAccount", () =>
    adoptAccount(ports, secrets, { restored }),
  );

export const formatTemplate = (
  template: string,
  vars: Record<string, string>,
): string => template.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
